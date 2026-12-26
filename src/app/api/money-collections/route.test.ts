import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  sendTelegramMessage: vi.fn(),
  afterTasks: [] as Promise<unknown>[],
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('next/server', () => ({ after: (task: () => unknown) => { mocks.afterTasks.push(Promise.resolve().then(task)); } }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', () => ({ sendTelegramMessage: mocks.sendTelegramMessage }));

import { POST } from './route';

const CLUB = '290c5c33-9dfa-464a-a072-ef5a231f5308';
const REQUEST = '11111111-2222-4333-8444-555555555555';
const DATE = '2026-11-03';

type RpcResult = { data: unknown; error: { code: string; message: string; hint?: string } | null };

function mockSupabase({
  rpcResult = { data: true, error: null } as RpcResult,
  /** Answers for successive calls, in order; `rpcResult` answers any call after them. */
  rpcResults = [] as RpcResult[],
  user = { id: 'u1', email: 'o@example.test', user_metadata: {} } as object | null,
  /** The row a repeated request id holds, as `money_collections` answers it. */
  storedRow = null as { amount: unknown } | null,
} = {}) {
  const queue = [...rpcResults];
  const rpc = vi.fn(() => Promise.resolve(queue.shift() ?? rpcResult));
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    builder.select = () => builder;
    builder.eq = () => builder;
    builder.maybeSingle = () => Promise.resolve(table === 'money_collections'
      ? { data: storedRow, error: null }
      : { data: { full_name: 'Mother' }, error: null });
    return builder;
  });
  mocks.createClient.mockResolvedValue({ auth: { getUser: () => Promise.resolve({ data: { user } }) }, from, rpc });
  return { rpc };
}

async function call(body: unknown): Promise<Response> {
  const response = await POST(new Request('https://example.test/api/money-collections', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  await Promise.all(mocks.afterTasks.splice(0));
  return response;
}

const body = { clubId: CLUB, requestId: REQUEST, date: DATE, amounts: { cash: 3_000_000, card: 0, terminal: 500_000 }, comment: ' three days ' };

describe('/api/money-collections', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'token');
    vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', CLUB);
    vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', '-1001');
    mocks.sendTelegramMessage.mockResolvedValue({});
  });

  it('collects as the user, dropping zero methods, and tells the club group', async () => {
    const { rpc } = mockSupabase();
    expect((await call(body)).status).toBe(201);
    expect(rpc).toHaveBeenCalledWith('collect_money', {
      p_club_id: CLUB, p_request_id: REQUEST, p_date: DATE, p_amounts: { cash: 3_000_000, terminal: 500_000 }, p_comment: 'three days',
    });
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
      chatId: '-1001',
      text: expect.stringContaining('Деньги собраны: 3 500 000 UZS'),
    }));
  });

  it('collects the bar\'s cash on a line of its own, never in the Game Club sum', async () => {
    const { rpc } = mockSupabase();
    expect((await call({ ...body, amounts: { cash: 3_000_000, bar: 700_000 } })).status).toBe(201);
    expect(rpc).toHaveBeenCalledWith('collect_money', expect.objectContaining({ p_amounts: { cash: 3_000_000, bar: 700_000 } }));
    const text = mocks.sendTelegramMessage.mock.calls[0][0].text as string;
    expect(text).toContain('Деньги собраны: 3 000 000 UZS');
    expect(text).toContain('🍺 Бар: 700 000 UZS');
    expect(text).not.toContain('3 700 000');
  });

  it('collects the bar alone without a Game Club sum', async () => {
    mockSupabase();
    expect((await call({ ...body, amounts: { bar: 450_000 } })).status).toBe(201);
    const text = mocks.sendTelegramMessage.mock.calls[0][0].text as string;
    expect(text.split('\n')[0]).toBe('💼 Деньги собраны');
    expect(text).toContain('🍺 Бар: 450 000 UZS');
  });

  it('does not notify twice for a retried request', async () => {
    mockSupabase({ rpcResult: { data: false, error: null } });
    expect((await call(body)).status).toBe(200);
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('refuses malformed bodies and nothing to collect', async () => {
    mockSupabase();
    expect((await call({ ...body, amounts: { cash: 0 } })).status).toBe(400);
    expect((await call({ ...body, amounts: { usd: 5 } })).status).toBe(400);
    expect((await call({ ...body, amounts: { cash: 1.5 } })).status).toBe(400);
    expect((await call({ ...body, requestId: 'x' })).status).toBe(400);
  });

  it('maps refusals', async () => {
    mockSupabase({ user: null });
    expect((await call(body)).status).toBe(401);
    mockSupabase({ rpcResult: { data: null, error: { code: '42501', message: 'no' } } });
    expect((await call(body)).status).toBe(403);
    mockSupabase({ rpcResult: { data: null, error: { code: 'P0001', message: 'short', hint: 'INSUFFICIENT_BALANCE' } } });
    expect((await call(body)).status).toBe(409);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockSupabase({ rpcResult: { data: null, error: { code: 'XX000', message: 'boom' } } });
    expect((await call(body)).status).toBe(500);
  });

  describe('a one-tap collect of an income entry, by method', () => {
    const CASH = '22222222-3333-4444-8555-666666666666';
    const CARD = '33333333-4444-4555-8666-777777777777';
    const PS = '44444444-5555-4666-8777-888888888888';
    const parts = { clubId: CLUB, date: DATE, parts: [
      { requestId: CASH, method: 'cash', amount: 1_200_000 },
      { requestId: CARD, method: 'card', amount: 350_000 },
      { requestId: PS, method: 'playstation', amount: 250_000 },
    ] };

    it('collects each method under its own request id, in order, and tells the club group once', async () => {
      const { rpc } = mockSupabase();
      const response = await call(parts);
      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({
        saved: ['cash', 'card', 'playstation'], alreadyStored: [], stored: { cash: 1_200_000, card: 350_000, playstation: 250_000 }, failure: null,
      });
      // The entry's own day's money (249), unlike the form's collect by hand.
      expect(rpc.mock.calls.map((args) => (args as unknown[])[0])).toEqual(Array(3).fill('collect_day_money'));
      expect(rpc.mock.calls.map((args) => (args as unknown[])[1])).toEqual([
        { p_club_id: CLUB, p_request_id: CASH, p_date: DATE, p_amounts: { cash: 1_200_000 }, p_comment: null },
        { p_club_id: CLUB, p_request_id: CARD, p_date: DATE, p_amounts: { card: 350_000 }, p_comment: null },
        { p_club_id: CLUB, p_request_id: PS, p_date: DATE, p_amounts: { playstation: 250_000 }, p_comment: null },
      ]);
      expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
      expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
        text: expect.stringContaining('Деньги собраны: 1 800 000 UZS'),
      }));
    });

    it('stops at the first refusal, keeps what was stored and names the refused method', async () => {
      const { rpc } = mockSupabase({ rpcResults: [
        { data: true, error: null },
        { data: null, error: { code: 'P0001', message: 'short', hint: 'INSUFFICIENT_BALANCE' } },
      ] });
      const response = await call(parts);
      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({
        saved: ['cash'], alreadyStored: [], stored: { cash: 1_200_000 }, failure: { method: 'card', code: 'INSUFFICIENT_BALANCE' }, code: 'INSUFFICIENT_BALANCE',
      });
      expect(rpc).toHaveBeenCalledTimes(2);
      expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
      expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('Деньги собраны: 1 200 000 UZS') }));
    });

    it('answers with the refusal\'s status when nothing was stored', async () => {
      mockSupabase({ rpcResult: { data: null, error: { code: '42501', message: 'no' } } });
      const response = await call(parts);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ saved: [], alreadyStored: [], stored: {}, failure: { method: 'cash', code: 'FORBIDDEN' }, code: 'FORBIDDEN' });
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('does not tell the group again about a method stored before, and says what it holds', async () => {
      mockSupabase({ rpcResults: [{ data: false, error: null }, { data: true, error: null }, { data: false, error: null }], storedRow: { amount: '1000000' } });
      const response = await call(parts);
      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({
        saved: ['cash', 'card', 'playstation'],
        alreadyStored: ['cash', 'playstation'],
        // What the earlier collect stored, not what this tap asked for.
        stored: { cash: 1_000_000, card: 350_000, playstation: 1_000_000 },
        failure: null,
      });
      expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
      expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('Деньги собраны: 350 000 UZS') }));

      vi.clearAllMocks();
      mockSupabase({ rpcResult: { data: false, error: null } });
      const repeat = await call(parts);
      expect(repeat.status).toBe(200);
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('treats a concurrent save of the same request (unique violation) as already stored and goes on', async () => {
      const { rpc } = mockSupabase({ rpcResults: [
        { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "money_collections_request_method"' } },
        { data: true, error: null },
        { data: true, error: null },
      ] });
      const response = await call(parts);
      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({
        saved: ['cash', 'card', 'playstation'],
        alreadyStored: ['cash'],
        // The row could not be read back: the part's own amount stands in.
        stored: { cash: 1_200_000, card: 350_000, playstation: 250_000 },
        failure: null,
      });
      expect(rpc).toHaveBeenCalledTimes(3);
      expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('Деньги собраны: 600 000 UZS') }));
    });

    it('refuses malformed parts', async () => {
      const { rpc } = mockSupabase();
      const part = parts.parts[0];
      for (const bad of [
        [],
        [{ ...part, requestId: 'x' }],
        [{ ...part, method: 'usd' }],
        // A one-tap collect is a Game Club income entry's; the bar is collected through the form.
        [{ ...part, method: 'bar' }],
        [{ ...part, amount: 0 }],
        [{ ...part, amount: 1.5 }],
        [part, { ...part, requestId: CARD }],
        [part, { ...parts.parts[1], requestId: CASH }],
        [...parts.parts, { requestId: '55555555-6666-4777-8888-999999999999', method: 'terminal', amount: 1 }, { requestId: '66666666-7777-4888-8999-aaaaaaaaaaaa', method: 'terminal', amount: 1 }],
      ]) {
        expect((await call({ ...parts, parts: bad })).status).toBe(400);
      }
      expect((await call({ ...parts, amounts: { cash: 1 } })).status).toBe(400);
      expect(rpc).not.toHaveBeenCalled();
    });
  });
});
