import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  editTelegramMessage: vi.fn(),
  sendTelegramMessage: vi.fn(),
  recollect: vi.fn(async () => []),
  isMonthClosed: vi.fn(async () => false),
  afterTasks: [] as Promise<unknown>[],
}));

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/supabase/monthCloses', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase/monthCloses')>()),
  fetchIsMonthClosed: mocks.isMonthClosed,
}));
vi.mock('@/lib/closedDayCollect', () => ({ recollectClosedDaysAndNotify: mocks.recollect }));
// after() needs a live request scope; run the task immediately and let tests await it.
vi.mock('next/server', () => ({ after: (task: () => unknown) => { mocks.afterTasks.push(Promise.resolve().then(task)); } }));
vi.mock('@/lib/telegram/editTelegramMessage', () => ({
  editTelegramMessage: mocks.editTelegramMessage,
}));
vi.mock('@/lib/telegram/expenseNotification', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/telegram/expenseNotification')>()),
  buildExpenseNotification: vi.fn(() => 'expense'),
}));
vi.mock('@/lib/telegram/sendDailyFinanceReport', async (importOriginal) => ({
  isIsoDate: (await importOriginal<typeof import('@/lib/telegram/sendDailyFinanceReport')>()).isIsoDate,
  sendTelegramMessage: mocks.sendTelegramMessage,
}));
vi.mock('@/types', () => ({ PAYMENT_METHODS: ['cash', 'terminal', 'card'], EXPENSE_PAYMENT_METHODS: ['cash', 'terminal', 'card', 'playstation', 'usd'] }));

import { buildExpenseNotification } from '@/lib/telegram/expenseNotification';
import { DELETE, PATCH, POST } from './route';

const CLUB_ID = '290c5c33-9dfa-464a-a072-ef5a231f5308';
const EXPENSE_ID = '40c05af5-5a59-45ae-a891-19a18228a721';

async function DELETE_AND_FLUSH(request: Request) {
  const response = await DELETE(request);
  await Promise.all(mocks.afterTasks.splice(0));
  return response;
}

function deleteRequest() {
  return new Request('https://example.test/api/expenses', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clubId: CLUB_ID, expenseId: EXPENSE_ID }),
  });
}

function queryResult<T>(data: T, error: { message: string } | null = null) {
  const builder = {
    data,
    error,
    select: vi.fn(),
    delete: vi.fn(),
    insert: vi.fn(),
    upsert: vi.fn(),
    update: vi.fn(),
    single: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn(),
    then: (resolve: (value: { data: T; error: { message: string } | null }) => unknown) => (
      Promise.resolve({ data, error }).then(resolve)
    ),
  };
  builder.select.mockReturnValue(builder);
  builder.delete.mockReturnValue(builder);
  builder.insert.mockReturnValue(builder);
  builder.upsert.mockReturnValue(builder);
  builder.update.mockReturnValue(builder);
  builder.eq.mockReturnValue(builder);
  builder.single.mockResolvedValue({ data, error });
  builder.maybeSingle.mockResolvedValue({ data, error });
  return builder;
}

function mockSupabase(expense: Record<string, unknown> & {
  id: string;
  salary_entry_id?: string;
  telegram_chat_id: string | null;
  telegram_message_id: number | null;
}, deletedRows: { id: string }[] = [{ id: EXPENSE_ID }]) {
  const membershipQuery = queryResult({ role: 'owner' });
  const expenseQuery = queryResult(expense);
  const deleteQuery = queryResult(deletedRows);
  const rpc = vi.fn().mockResolvedValue({ error: null });
  let expenseCall = 0;
  const from = vi.fn((table: string) => {
    if (table === 'club_memberships') return membershipQuery;
    expenseCall += 1;
    return expenseCall === 1 ? expenseQuery : deleteQuery;
  });
  mocks.createClient.mockResolvedValue({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
    from,
    rpc,
  });
  return { deleteQuery, rpc };
}

describe('expense deletion route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'bot-token');
    vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', CLUB_ID);
    vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', '-1001');
    mocks.sendTelegramMessage.mockResolvedValue({ result: { chat: { id: -1001 }, message_id: 8 } });
  });

  it('never replies to a Telegram message outside the club\'s configured group', async () => {
    const { deleteQuery } = mockSupabase({
      id: EXPENSE_ID,
      telegram_chat_id: '-1009',
      telegram_message_id: 42,
    });

    const response = await DELETE_AND_FLUSH(deleteRequest());

    expect(response.status).toBe(200);
    expect(deleteQuery.delete).toHaveBeenCalledOnce();
    expect(mocks.sendTelegramMessage).toHaveBeenCalledOnce();
    expect(mocks.sendTelegramMessage.mock.calls[0][0]).not.toHaveProperty('replyToMessageId');
    expect(mocks.sendTelegramMessage.mock.calls[0][0]).toMatchObject({ chatId: '-1001' });
  });

  it('keeps the original message and replies to it with the deletion notice, after the expense is deleted', async () => {
    const { deleteQuery } = mockSupabase({
      id: EXPENSE_ID,
      telegram_chat_id: '-1001',
      telegram_message_id: 42,
      amount: 50000, category: 'electricity', payment_method: 'cash', payment_source: 'game_club', date: '2026-10-20', comment: null,
    });

    const response = await DELETE_AND_FLUSH(deleteRequest());

    expect(response.status).toBe(200);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledOnce();
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
      botToken: 'bot-token',
      chatId: '-1001',
      replyToMessageId: 42,
      text: expect.stringContaining('🗑 Удалён расход'),
    }));
    expect(deleteQuery.delete).toHaveBeenCalledOnce();
    expect(deleteQuery.delete.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.sendTelegramMessage.mock.invocationCallOrder[0],
    );
  });

  it('returns 404 and sends nothing when no row was deleted', async () => {
    mockSupabase({ id: EXPENSE_ID, telegram_chat_id: '-1001', telegram_message_id: 42 }, []);
    const response = await DELETE_AND_FLUSH(deleteRequest());
    expect(response.status).toBe(404);
    expect((await response.json()).code).toBe('NOT_FOUND');
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('posts a plain deletion notice to the club group when no message is stored', async () => {
    mockSupabase({
      id: EXPENSE_ID, telegram_chat_id: null, telegram_message_id: null,
      amount: 50000, category: 'electricity', payment_method: 'cash', payment_source: 'game_club', date: '2026-10-20', comment: null,
    });
    expect((await DELETE_AND_FLUSH(deleteRequest())).status).toBe(200);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
      chatId: '-1001',
      text: expect.stringContaining('🗑 Удалён расход'),
    }));
    expect(mocks.sendTelegramMessage.mock.calls[0][0]).not.toHaveProperty('replyToMessageId');
  });

  it('still deletes the expense when Telegram refuses the notice', async () => {
    const { deleteQuery } = mockSupabase({
      id: EXPENSE_ID,
      telegram_chat_id: '-1001',
      telegram_message_id: 42,
    });
    mocks.sendTelegramMessage.mockRejectedValue(new Error('Bad Request: chat not found'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const response = await DELETE_AND_FLUSH(deleteRequest());

    expect(response.status).toBe(200);
    expect(deleteQuery.delete).toHaveBeenCalledOnce();
  });

  it('sends payroll payments to Salaries, where a deletion reason is required', async () => {
    const { deleteQuery, rpc } = mockSupabase({ id: EXPENSE_ID, salary_entry_id: 'salary-entry', telegram_chat_id: '-1001', telegram_message_id: 42 });
    const response = await DELETE_AND_FLUSH(deleteRequest());
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'SALARY_PAYMENT_IMMUTABLE' });
    expect(rpc).not.toHaveBeenCalled();
    expect(deleteQuery.delete).not.toHaveBeenCalled();
  });

  describe('money back to the till of a closed day', () => {
    const tillExpense = {
      id: EXPENSE_ID, telegram_chat_id: null, telegram_message_id: null,
      amount: 330000, category: 'repair', payment_method: 'cash', payment_source: 'game_club', date: '2026-12-03', comment: 'x',
      paid_from_reserve: false, paid_from_collected: false,
    };

    it('collects a deleted Game Club till expense into its closed day, after the delete, with the same reply', async () => {
      const { deleteQuery } = mockSupabase(tillExpense);
      const response = await DELETE_AND_FLUSH(deleteRequest());
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ deleted: true });
      expect(mocks.recollect).toHaveBeenCalledOnce();
      expect(mocks.recollect).toHaveBeenCalledWith(expect.anything(), { id: 'user-1' }, CLUB_ID, ['2026-12-03']);
      expect(deleteQuery.delete.mock.invocationCallOrder[0]).toBeLessThan(mocks.recollect.mock.invocationCallOrder[0]);
    });

    it.each([
      ['bar', { payment_source: 'bar' }],
      ['reserve', { paid_from_reserve: true }],
      ['collected', { paid_from_collected: true }],
      ['USD account', { payment_method: 'usd', usd_amount: 25 }],
    ])('leaves the till alone for a %s expense', async (_label, change) => {
      mockSupabase({ ...tillExpense, ...change });
      expect((await DELETE_AND_FLUSH(deleteRequest())).status).toBe(200);
      expect(mocks.recollect).not.toHaveBeenCalled();
    });

    it('collects nothing when nothing was deleted', async () => {
      mockSupabase(tillExpense, []);
      expect((await DELETE_AND_FLUSH(deleteRequest())).status).toBe(404);
      expect(mocks.recollect).not.toHaveBeenCalled();
    });
  });

  it('deletes legacy expenses that have no stored Telegram coordinates', async () => {
    const { deleteQuery } = mockSupabase({
      id: EXPENSE_ID,
      telegram_chat_id: null,
      telegram_message_id: null,
    });

    const response = await DELETE_AND_FLUSH(deleteRequest());

    expect(response.status).toBe(200);
    expect(deleteQuery.delete).toHaveBeenCalledOnce();
  });
});

describe('expense creation route', () => {
  const body = { clubId: CLUB_ID, date: '2026-10-01', amount: 50000, category: 'repair', paymentMethod: 'cash', paymentSource: 'game_club', comment: ' Fixed the  broken front door ' };
  const saved = { id: EXPENSE_ID, club_id: CLUB_ID, date: '2026-10-01', amount: 50000, category: 'repair', payment_method: 'cash', payment_source: 'game_club', comment: 'Fixed the  broken front door' };

  function mockCreate({ methods = ['cash', 'terminal'], upserted = saved as unknown, existing = null as unknown, insertError = null as { message: string; code?: string; hint?: string } | null } = {}) {
    const clubQuery = queryResult({ enabled_payment_methods: methods, business_day_start_hour: 6 });
    const writeQuery = queryResult(upserted, insertError);
    const existingQuery = queryResult(existing);
    const updateQuery = queryResult(null);
    const expenseQueries = [writeQuery, existingQuery];
    const from = vi.fn((table: string) => {
      if (table === 'clubs') return clubQuery;
      if (table === 'profiles') return queryResult({ full_name: 'Owner' });
      return expenseQueries.shift() ?? updateQuery;
    });
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1', user_metadata: {} } } }) },
      from,
    });
    return { writeQuery };
  }

  async function create(payload: Record<string, unknown>) {
    const response = await POST(new Request('https://example.test/api/expenses', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    }));
    await Promise.all(mocks.afterTasks.splice(0));
    return response;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'bot-token');
    vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', CLUB_ID);
    vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', '-1001');
    mocks.sendTelegramMessage.mockResolvedValue({ result: { chat: { id: -1001 }, message_id: 7 } });
    // 2026-10-15 10:00 in Tashkent (UTC+5); business today is 2026-10-15.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-15T05:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('rejects a date after the club business today', async () => {
    const { writeQuery } = mockCreate();
    const response = await create({ ...body, date: '2026-10-16' });
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('INVALID_REQUEST');
    expect(writeQuery.insert).not.toHaveBeenCalled();
  });

  it('accepts the business today before the day-start hour rolls over', async () => {
    // 2026-10-16 05:00 in Tashkent is still the 2026-10-15 business day (start hour 6).
    vi.setSystemTime(new Date('2026-10-16T00:00:00Z'));
    mockCreate();
    expect((await create({ ...body, date: '2026-10-15' })).status).toBe(201);
    expect((await create({ ...body, date: '2026-10-16' })).status).toBe(400);
  });

  it('rejects an impossible calendar date', async () => {
    const { writeQuery } = mockCreate();
    const response = await create({ ...body, date: '2026-02-30' });
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('INVALID_REQUEST');
    expect(writeQuery.insert).not.toHaveBeenCalled();
  });

  it.each(['22007', '22008'])('maps database date error %s to 400', async (code) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockCreate({ upserted: null, insertError: { message: 'Expenses cannot use a future business date', code } });
    const response = await create(body);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('INVALID_REQUEST');
  });

  it('says when the payment method does not hold enough money (125)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockCreate({ upserted: null, insertError: { message: 'Insufficient payment method balance: 400 available', code: 'P0001' } });
    const response = await create(body);
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe('INSUFFICIENT_BALANCE');
  });

  it('says when the dollars held have no purchase cost left to price a USD-account expense (184)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockCreate({
      methods: ['terminal'],
      upserted: null,
      insertError: { message: 'The dollars held have no sums cost left', code: '23514', hint: 'dollar_cost_unknown' },
    });
    const { amount: _sums, ...withoutSums } = body;
    void _sums;
    const response = await create({ ...withoutSums, id: EXPENSE_ID, paymentMethod: 'usd', usdAmount: 10 });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'DOLLAR_COST_UNKNOWN' });
  });

  it('takes a Game Club expense from PlayStation money without it being an enabled method', async () => {
    const { writeQuery } = mockCreate({ methods: ['terminal'], upserted: { ...saved, payment_method: 'playstation' } });
    const response = await create({ ...body, id: EXPENSE_ID, paymentMethod: 'playstation' });
    expect(response.status).toBe(201);
    expect(writeQuery.upsert).toHaveBeenCalledWith(expect.objectContaining({ payment_method: 'playstation', payment_source: 'game_club' }), expect.anything());
  });

  it('sends only the dollars of a USD-account expense and returns the sums the database counted them at', async () => {
    const priced = { ...saved, payment_method: 'usd', amount: 1_202_225, usd_amount: 100, usd_rate: 12_022.25 };
    const { writeQuery } = mockCreate({ methods: ['terminal'], upserted: priced });
    const { amount: _sums, ...withoutSums } = body;
    void _sums;
    const response = await create({ ...withoutSums, id: EXPENSE_ID, paymentMethod: 'usd', usdAmount: 100 });
    expect(response.status).toBe(201);
    const row = writeQuery.upsert.mock.calls[0][0] as Record<string, unknown>;
    expect(row).toMatchObject({ payment_method: 'usd', usd_amount: 100 });
    expect(row).not.toHaveProperty('amount');
    expect(row).not.toHaveProperty('usd_rate');
    expect((await response.json()).expense).toMatchObject({ amount: 1_202_225, usd_rate: 12_022.25 });
  });

  it('accepts and ignores the sums and rate an older client still sends with dollars', async () => {
    const { writeQuery } = mockCreate({ methods: ['terminal'], upserted: { ...saved, payment_method: 'usd', amount: 1_202_225, usd_amount: 100, usd_rate: 12_022.25 } });
    const response = await create({ ...body, id: EXPENSE_ID, amount: 1_200_000, paymentMethod: 'usd', usdAmount: 100, usdRate: 12_000 });
    expect(response.status).toBe(201);
    const row = writeQuery.upsert.mock.calls[0][0] as Record<string, unknown>;
    expect(row).not.toHaveProperty('amount');
    expect(row).not.toHaveProperty('usd_rate');
  });

  it('returns a retried USD-account expense by its dollars, whatever sums it was counted at', async () => {
    const existing = { ...saved, payment_method: 'usd', amount: 1_202_225, usd_amount: 100, usd_rate: 12_022.25 };
    mockCreate({ methods: ['terminal'], upserted: null, existing });
    const retried = await create({ ...body, id: EXPENSE_ID, paymentMethod: 'usd', usdAmount: 100 });
    expect(retried.status).toBe(200);
    mockCreate({ methods: ['terminal'], upserted: null, existing });
    expect((await create({ ...body, id: EXPENSE_ID, paymentMethod: 'usd', usdAmount: 90 })).status).toBe(409);
  });

  it('needs dollars exactly on a USD-account expense, and only from Game Club money', async () => {
    mockCreate();
    expect((await create({ ...body, paymentMethod: 'usd' })).status).toBe(400);
    expect((await create({ ...body, paymentMethod: 'usd', usdAmount: 0.001 })).status).toBe(400);
    expect((await create({ ...body, paymentMethod: 'usd', usdAmount: 100, usdRate: 0 })).status).toBe(400);
    expect((await create({ ...body, paymentMethod: 'usd', usdAmount: 100, amount: -1 })).status).toBe(400);
    expect((await create({ ...body, usdAmount: 100, usdRate: 12_600 })).status).toBe(400);
    expect((await create({ ...body, usdAmount: 100 })).status).toBe(400);
    const { amount: _sums, ...withoutSums } = body;
    void _sums;
    expect((await create({ ...withoutSums })).status).toBe(400);
    const bar = await create({ ...body, category: 'cleaning', paymentMethod: 'usd', paymentSource: 'bar', usdAmount: 100, usdRate: 12_600 });
    expect((await bar.json()).code).toBe('PAYMENT_METHOD_DISABLED');
  });

  it('takes investments from Game Club money or the reserve', async () => {
    for (const source of [{ paymentSource: 'game_club' }, { fromReserve: true }]) {
      mockCreate();
      expect((await create({ ...body, category: 'investments', ...source })).status).toBe(201);
    }
  });

  it('takes only cleaning and food and drinks from Bar money', async () => {
    for (const payload of [
      { category: 'cleaning', paymentSource: 'bar' },
      { category: 'food_drinks', paymentSource: 'bar' },
      { category: 'food_drinks', paymentSource: 'game_club' },
      { category: 'food_drinks', fromReserve: true },
    ]) {
      mockCreate();
      expect((await create({ ...body, ...payload })).status).toBe(201);
    }
    mockCreate();
    expect((await create({ ...body, category: 'repair', paymentSource: 'bar' })).status).toBe(400);
  });

  it('takes hot dogs from bar money, the reserve and dollars, never from Game Club money (276)', async () => {
    const hotdog = { ...body, category: 'hotdog' };
    for (const payload of [{}, { fromCollected: true }, { paymentMethod: 'terminal' }]) {
      const { writeQuery } = mockCreate();
      expect((await create({ ...hotdog, ...payload })).status).toBe(400);
      expect(writeQuery.insert).not.toHaveBeenCalled();
    }
    for (const payload of [{ paymentSource: 'bar' }, { fromReserve: true }, { amount: undefined, paymentMethod: 'usd', usdAmount: 10 }]) {
      mockCreate();
      expect((await create({ ...hotdog, ...payload })).status).toBe(201);
    }
    mockCreate({ insertError: { message: 'Bar money is cash: a bar expense is paid in cash.', code: '23514', hint: 'bar_money_only' } });
    const refusal = await create({ ...hotdog, paymentSource: 'bar' });
    expect([refusal.status, (await refusal.json()).code]).toEqual([409, 'BAR_MONEY_ONLY']);
  });

  it('pays a Bar expense from collected bar money in cash only (201)', async () => {
    const { writeQuery } = mockCreate();
    expect((await create({ ...body, category: 'cleaning', paymentSource: 'bar', fromCollected: true })).status).toBe(201);
    expect(writeQuery.upsert.mock.calls.concat(writeQuery.insert.mock.calls)[0]?.[0]).toMatchObject({ payment_source: 'bar', paid_from_collected: true });
    for (const payload of [
      { paymentMethod: 'terminal' },
      { paymentMethod: 'card' },
      { fromReserve: true },
    ]) {
      mockCreate();
      expect((await create({ ...body, category: 'cleaning', paymentSource: 'bar', fromCollected: true, ...payload })).status).toBe(400);
    }
    // Game Club money from collected keeps every method in sums.
    mockCreate();
    expect((await create({ ...body, paymentMethod: 'terminal', fromCollected: true })).status).toBe(201);
  });

  it('refuses PlayStation money for a Bar expense', async () => {
    mockCreate();
    const response = await create({ ...body, category: 'cleaning', paymentMethod: 'playstation', paymentSource: 'bar' });
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('PAYMENT_METHOD_DISABLED');
  });

  it('rejects a payment method the club has not enabled', async () => {
    mockCreate({ methods: ['terminal'] });
    const response = await create(body);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('PAYMENT_METHOD_DISABLED');
  });

  it('inserts once for a client id and notifies after the response', async () => {
    const { writeQuery } = mockCreate();
    const response = await create({ ...body, id: EXPENSE_ID });
    expect(response.status).toBe(201);
    expect(writeQuery.upsert).toHaveBeenCalledWith(expect.objectContaining({ id: EXPENSE_ID, comment: 'Fixed the  broken front door' }), { onConflict: 'id', ignoreDuplicates: true });
    expect(mocks.sendTelegramMessage).toHaveBeenCalledOnce();
  });

  it('returns the saved row for a retried id without notifying again', async () => {
    mockCreate({ upserted: null, existing: saved });
    const response = await create({ ...body, id: EXPENSE_ID });
    expect(response.status).toBe(200);
    expect((await response.json()).created).toBe(false);
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('rejects a reused id with different values', async () => {
    mockCreate({ upserted: null, existing: { ...saved, amount: 1 } });
    expect((await create({ ...body, id: EXPENSE_ID })).status).toBe(409);
  });

  it('links a chosen planned expense and leaves the column out otherwise', async () => {
    const presetId = '9b2f4c1e-3d5a-4e6f-8a7b-1c2d3e4f5a6b';
    const linked = mockCreate();
    expect((await create({ ...body, presetId })).status).toBe(201);
    expect(linked.writeQuery.insert).toHaveBeenCalledWith(expect.objectContaining({ preset_id: presetId }));

    const plain = mockCreate();
    expect((await create({ ...body, presetId: null })).status).toBe(201);
    expect(plain.writeQuery.insert).toHaveBeenCalledWith(expect.not.objectContaining({ preset_id: expect.anything() }));

    const malformed = mockCreate();
    expect((await create({ ...body, presetId: 'electricity' })).status).toBe(400);
    expect(malformed.writeQuery.insert).not.toHaveBeenCalled();
  });

  it('still inserts without a client id', async () => {
    const { writeQuery } = mockCreate();
    expect((await create(body)).status).toBe(201);
    expect(writeQuery.insert).toHaveBeenCalledOnce();
  });

  it('requires a note of at least three words before the database', async () => {
    const { writeQuery } = mockCreate();
    for (const comment of [undefined, null, '', '   ', 'non', 'suv bar']) {
      const response = await create({ ...body, comment });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'The note must have at least 3 words', code: 'NOTE_REQUIRED' });
    }
    expect(writeQuery.insert).not.toHaveBeenCalled();
    expect(writeQuery.upsert).not.toHaveBeenCalled();
  });

  it('reports the database note rule with its own code', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockCreate({ upserted: null, insertError: { message: 'The note must have at least 3 words.', code: '23514' } });
    const response = await create(body);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('NOTE_REQUIRED');
  });

  it('hides database text behind a stable code', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockCreate({ upserted: null, insertError: { message: 'relation "x" is broken', code: 'XX000' } });
    const response = await create(body);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Expense change failed', code: 'SERVER_ERROR' });
  });

  it('reports an archived or mismatched planned expense with its own code', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const presetId = '9b2f4c1e-3d5a-4e6f-8a7b-1c2d3e4f5a6b';
    for (const message of ['Expense preset is not available.', 'Expense does not match its preset.']) {
      mockCreate({ upserted: null, insertError: { message, code: '23514' } });
      const response = await create({ ...body, presetId });
      expect(response.status).toBe(409);
      expect((await response.json()).code).toBe('PRESET_UNAVAILABLE');
    }
  });
});

describe('expense payment method route', () => {
  const baseExpense = {
    id: EXPENSE_ID, club_id: CLUB_ID, date: '2026-10-24', amount: 8000, category: 'food_drinks',
    payment_method: 'cash', payment_source: 'bar', comment: 'non', created_by: 'user-1',
    salary_entry_id: null as string | null, telegram_chat_id: '-1001' as string | null, telegram_message_id: 42 as number | null,
    paid_from_reserve: false as boolean,
  };

  function mockPatchSupabase(expense: typeof baseExpense | null, rpcError: { message: string; code?: string } | null = null) {
    const rpc = vi.fn().mockResolvedValue({ error: rpcError });
    const from = vi.fn((table: string) => (
      table === 'clubs' ? queryResult({ enabled_payment_methods: ['cash', 'terminal'] })
        : table === 'profiles' ? queryResult({ full_name: 'Alisher' })
          : queryResult(expense)
    ));
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
      from,
      rpc,
    });
    return { rpc };
  }

  async function patch(paymentMethod: unknown) {
    const response = await PATCH(new Request('https://example.test/api/expenses', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clubId: CLUB_ID, expenseId: EXPENSE_ID, paymentMethod }),
    }));
    await Promise.all(mocks.afterTasks.splice(0));
    return response;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'bot-token');
    vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', CLUB_ID);
    vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', '-1001');
    mocks.editTelegramMessage.mockResolvedValue(undefined);
  });

  it('changes the method through the RPC and edits the group message', async () => {
    const { rpc } = mockPatchSupabase({ ...baseExpense, payment_source: 'game_club' });
    const response = await patch('terminal');
    expect(response.status).toBe(200);
    expect((await response.json()).expense.payment_method).toBe('terminal');
    expect(rpc).toHaveBeenCalledWith('update_expense_payment_method', {
      p_club_id: CLUB_ID, p_expense_id: EXPENSE_ID, p_payment_method: 'terminal',
    });
    expect(mocks.editTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ chatId: '-1001', messageId: 42 }));
    // The edit is silent, so the change is also announced.
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
      chatId: '-1001',
      text: expect.stringContaining('Оплата: Наличные → Терминал'),
    }));
  });

  it('rejects unknown and disabled methods', async () => {
    const { rpc } = mockPatchSupabase(baseExpense);
    expect((await patch('dollars')).status).toBe(400);
    const disabled = await patch('card');
    expect((await disabled.json()).code).toBe('PAYMENT_METHOD_DISABLED');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('moves a Game Club expense to PlayStation money but not a Bar one', async () => {
    const gameClub = mockPatchSupabase({ ...baseExpense, payment_source: 'game_club' });
    expect((await patch('playstation')).status).toBe(200);
    expect(gameClub.rpc).toHaveBeenCalledWith('update_expense_payment_method', {
      p_club_id: CLUB_ID, p_expense_id: EXPENSE_ID, p_payment_method: 'playstation',
    });
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.stringContaining('Оплата: Наличные → PlayStation'),
    }));

    const bar = mockPatchSupabase(baseExpense);
    expect((await (await patch('playstation')).json()).code).toBe('PAYMENT_METHOD_DISABLED');
    expect(bar.rpc).not.toHaveBeenCalled();
  });

  it('keeps a Bar expense in cash, while a salary from bar money may move to Terminal (276)', async () => {
    const bar = mockPatchSupabase(baseExpense);
    expect((await (await patch('terminal')).json()).code).toBe('PAYMENT_METHOD_DISABLED');
    expect(bar.rpc).not.toHaveBeenCalled();
    const salary = mockPatchSupabase({ ...baseExpense, category: 'salary', salary_entry_id: 'salary-entry' } as typeof baseExpense);
    expect((await patch('terminal')).status).toBe(200);
    expect(salary.rpc).toHaveBeenCalledWith('update_salary_payment_method', expect.objectContaining({ p_payment_method: 'terminal' }));
  });

  it('never moves an expense into or out of dollars', async () => {
    const toDollars = mockPatchSupabase({ ...baseExpense, payment_source: 'game_club' });
    expect((await (await patch('usd')).json()).code).toBe('INVALID_REQUEST');
    expect(toDollars.rpc).not.toHaveBeenCalled();
    const fromDollars = mockPatchSupabase({ ...baseExpense, payment_source: 'game_club', payment_method: 'usd' });
    expect((await (await patch('cash')).json()).code).toBe('INVALID_REQUEST');
    expect(fromDollars.rpc).not.toHaveBeenCalled();
  });

  it('moves a payroll payment through the salary method RPC', async () => {
    const salary = { ...baseExpense, category: 'salary', payment_source: 'game_club', salary_entry_id: 'salary-entry' };
    const { rpc } = mockPatchSupabase(salary);
    const response = await patch('terminal');
    expect(response.status).toBe(200);
    expect((await response.json()).expense).toMatchObject({ payment_method: 'terminal', salary_entry_id: 'salary-entry' });
    expect(rpc).toHaveBeenCalledWith('update_salary_payment_method', {
      p_club_id: CLUB_ID, p_expense_id: EXPENSE_ID, p_payment_method: 'terminal',
    });
    const playstation = mockPatchSupabase(salary);
    expect((await (await patch('playstation')).json()).code).toBe('INVALID_REQUEST');
    expect(playstation.rpc).not.toHaveBeenCalled();
  });

  it('keeps where a payroll payment was paid from: collected money moves method, the reserve keeps its sums (212)', async () => {
    const salary = { ...baseExpense, category: 'salary', payment_source: 'game_club', salary_entry_id: 'salary-entry' };
    const collected = mockPatchSupabase({ ...salary, paid_from_collected: true } as typeof baseExpense);
    const moved = await patch('terminal');
    expect(moved.status).toBe(200);
    expect((await moved.json()).expense).toMatchObject({ payment_method: 'terminal', paid_from_collected: true });
    expect(collected.rpc).toHaveBeenCalledWith('update_salary_payment_method', expect.objectContaining({ p_payment_method: 'terminal' }));
    // The edited group message still says that collected money paid it.
    expect(buildExpenseNotification).toHaveBeenLastCalledWith(expect.objectContaining({ paymentMethod: 'terminal', fromCollected: true }));

    mocks.editTelegramMessage.mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reserve = mockPatchSupabase({ ...salary, paid_from_reserve: true }, {
      message: 'A reserve purchase keeps its amount, side and payment method.', code: '23514',
    });
    const refused = await patch('terminal');
    expect(refused.status).toBe(400);
    expect((await refused.json()).code).toBe('CHECK_FAILED');
    expect(reserve.rpc).toHaveBeenCalledWith('update_salary_payment_method', expect.anything());
    expect(mocks.editTelegramMessage).not.toHaveBeenCalled();
  });

  it('never edits a message outside the club group, nor after a refused write', async () => {
    mockPatchSupabase({ ...baseExpense, payment_source: 'game_club', telegram_chat_id: '-1009' });
    expect((await patch('terminal')).status).toBe(200);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockPatchSupabase({ ...baseExpense, payment_source: 'game_club' }, { message: 'Only a club owner can change an expense.', code: '42501' });
    expect((await patch('terminal')).status).toBe(403);
    expect(mocks.editTelegramMessage).not.toHaveBeenCalled();
  });
  describe('date', () => {
    async function patchBody(body: Record<string, unknown>) {
      const response = await PATCH(new Request('https://example.test/api/expenses', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ clubId: CLUB_ID, expenseId: EXPENSE_ID, ...body }),
      }));
      await Promise.all(mocks.afterTasks.splice(0));
      return response;
    }

    beforeEach(() => {
      // 2026-10-25 10:00 in Tashkent: business today is 2026-10-25.
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-10-25T05:00:00Z'));
    });
    afterEach(() => { vi.useRealTimers(); });

    it('moves the expense through the date RPC and edits the group message', async () => {
      const { rpc } = mockPatchSupabase(baseExpense);
      const response = await patchBody({ date: '2026-10-20' });
      expect(response.status).toBe(200);
      expect((await response.json()).expense).toMatchObject({ date: '2026-10-20', payment_method: 'cash' });
      expect(rpc).toHaveBeenCalledOnce();
      expect(rpc).toHaveBeenCalledWith('update_expense_date', { p_club_id: CLUB_ID, p_expense_id: EXPENSE_ID, p_date: '2026-10-20' });
      expect(mocks.editTelegramMessage).toHaveBeenCalledOnce();
      expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
        text: expect.stringMatching(/✏️ Изменён расход[\s\S]*Дата: 24 октября → 20 октября/),
      }));
    });

    it('changes the method and the date together, and skips unchanged values', async () => {
      const both = mockPatchSupabase({ ...baseExpense, payment_source: 'game_club' });
      expect((await patchBody({ date: '2026-10-20', paymentMethod: 'terminal' })).status).toBe(200);
      expect(both.rpc.mock.calls.map(([name]) => name)).toEqual(['update_expense_payment_method', 'update_expense_date']);
      const same = mockPatchSupabase(baseExpense);
      mocks.sendTelegramMessage.mockClear();
      expect((await patchBody({ date: baseExpense.date })).status).toBe(200);
      expect(same.rpc).not.toHaveBeenCalled();
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('rejects a future, impossible or missing change', async () => {
      const { rpc } = mockPatchSupabase(baseExpense);
      for (const body of [{ date: '2026-10-26' }, { date: '2026-02-30' }, { date: 20261020 }, {}]) {
        expect((await patchBody(body)).status).toBe(400);
      }
      expect(rpc).not.toHaveBeenCalled();
    });

    it('leaves payroll payments to Salaries', async () => {
      const { rpc } = mockPatchSupabase({ ...baseExpense, salary_entry_id: 'salary-entry' });
      expect((await (await patchBody({ date: '2026-10-20' })).json()).code).toBe('SALARY_PAYMENT_IMMUTABLE');
      expect(rpc).not.toHaveBeenCalled();
    });

    it('collects the money a Game Club till expense gave back into its closed day, old and new date', async () => {
      const gameClub = { ...baseExpense, payment_source: 'game_club' };
      const { rpc } = mockPatchSupabase(gameClub);
      const response = await patchBody({ date: '2026-10-20' });
      expect(response.status).toBe(200);
      expect((await response.json()).expense).toMatchObject({ date: '2026-10-20' });
      expect(mocks.recollect).toHaveBeenCalledWith(expect.anything(), { id: 'user-1' }, CLUB_ID, ['2026-10-24', '2026-10-20']);
      expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(mocks.recollect.mock.invocationCallOrder[0]);

      mocks.recollect.mockClear();
      mockPatchSupabase(gameClub);
      expect((await patchBody({ paymentMethod: 'terminal' })).status).toBe(200);
      expect(mocks.recollect).toHaveBeenCalledWith(expect.anything(), { id: 'user-1' }, CLUB_ID, ['2026-10-24']);
    });

    it('still collects what the method step gave back when the date step is refused', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { rpc } = mockPatchSupabase({ ...baseExpense, payment_source: 'game_club' });
      rpc.mockImplementation((name: string) => Promise.resolve({
        error: name === 'update_expense_date' ? { message: 'The money for 2026-10-20 has been collected; this day is closed.', code: '55000' } : null,
      }));
      expect((await patchBody({ paymentMethod: 'terminal', date: '2026-10-20' })).status).not.toBe(200);
      expect(mocks.recollect).toHaveBeenCalledOnce();
      expect(mocks.recollect).toHaveBeenCalledWith(expect.anything(), { id: 'user-1' }, CLUB_ID, ['2026-10-24']);
    });

    it('makes no part of a correction whose day is in a closed month, or when that cannot be read (278)', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { rpc } = mockPatchSupabase({ ...baseExpense, payment_source: 'game_club' });
      mocks.isMonthClosed.mockResolvedValueOnce(true);
      const refused = await patchBody({ paymentMethod: 'terminal', date: '2026-09-20' });
      expect([refused.status, (await refused.json()).code]).toEqual([409, 'MONTH_CLOSED']);
      expect(mocks.isMonthClosed).toHaveBeenLastCalledWith(expect.anything(), CLUB_ID, ['2026-10-24', '2026-09-20']);
      mocks.isMonthClosed.mockRejectedValueOnce({ message: 'connection lost' });
      expect((await patchBody({ paymentMethod: 'terminal', date: '2026-09-20' })).status).toBe(500);
      expect(rpc).not.toHaveBeenCalled();
      expect(mocks.recollect).not.toHaveBeenCalled();
      // One change is one RPC: the database's own refusal is enough.
      mocks.isMonthClosed.mockClear();
      mockPatchSupabase({ ...baseExpense, payment_source: 'game_club' }, { message: 'The month 2026-09 is closed', code: '55000', hint: 'month_closed' } as never);
      expect((await (await patchBody({ date: '2026-09-20' })).json()).code).toBe('MONTH_CLOSED');
      expect(mocks.isMonthClosed).not.toHaveBeenCalled();
    });

    it('collects nothing when the first step is refused', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      mockPatchSupabase({ ...baseExpense, payment_source: 'game_club' }, { message: 'denied', code: '42501' });
      expect((await patchBody({ paymentMethod: 'terminal', date: '2026-10-20' })).status).toBe(403);
      expect(mocks.recollect).not.toHaveBeenCalled();
    });

    it('leaves the till alone for a bar, reserve or collected expense, or no change', async () => {
      for (const expense of [baseExpense, { ...baseExpense, payment_source: 'game_club', paid_from_reserve: true }]) {
        mockPatchSupabase(expense);
        expect((await patchBody({ date: '2026-10-20' })).status).toBe(200);
      }
      mockPatchSupabase({ ...baseExpense, payment_source: 'game_club', paid_from_collected: true } as typeof baseExpense);
      expect((await patchBody({ date: '2026-10-20' })).status).toBe(200);
      mockPatchSupabase({ ...baseExpense, payment_source: 'game_club' });
      expect((await patchBody({ date: baseExpense.date })).status).toBe(200);
      expect(mocks.recollect).not.toHaveBeenCalled();
    });
  });

  describe('category', () => {
    async function patchBody(body: Record<string, unknown>) {
      const response = await PATCH(new Request('https://example.test/api/expenses', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ clubId: CLUB_ID, expenseId: EXPENSE_ID, ...body }),
      }));
      await Promise.all(mocks.afterTasks.splice(0));
      return response;
    }

    it('moves the expense through the category RPC and announces the change', async () => {
      const { rpc } = mockPatchSupabase(baseExpense);
      const response = await patchBody({ category: 'cleaning' });
      expect(response.status).toBe(200);
      expect((await response.json()).expense).toMatchObject({ category: 'cleaning', preset_id: null });
      expect(rpc).toHaveBeenCalledOnce();
      expect(rpc).toHaveBeenCalledWith('update_expense_category', { p_club_id: CLUB_ID, p_expense_id: EXPENSE_ID, p_category: 'cleaning' });
      expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
        text: expect.stringMatching(/✏️ Изменён расход[\s\S]*Категория: Еда \/ Напитки → Уборка/),
      }));
    });

    it('refuses salary and unknown categories, and skips an unchanged one', async () => {
      const { rpc } = mockPatchSupabase(baseExpense);
      for (const category of ['salary', 'bitcoin', 7]) {
        expect((await patchBody({ category })).status).toBe(400);
      }
      expect((await patchBody({ category: baseExpense.category })).status).toBe(200);
      expect(rpc).not.toHaveBeenCalled();
    });

    it('keeps Bar money expenses on cleaning or food and drinks', async () => {
      const { rpc } = mockPatchSupabase(baseExpense);
      expect((await patchBody({ category: 'repair' })).status).toBe(400);
      expect(rpc).not.toHaveBeenCalled();
      const club = mockPatchSupabase({ ...baseExpense, category: 'cleaning', payment_source: 'game_club' });
      expect((await patchBody({ category: 'food_drinks' })).status).toBe(200);
      expect(club.rpc).toHaveBeenCalledWith('update_expense_category', { p_club_id: CLUB_ID, p_expense_id: EXPENSE_ID, p_category: 'food_drinks' });
      const bar = mockPatchSupabase(baseExpense);
      expect((await patchBody({ category: 'cleaning' })).status).toBe(200);
      expect(bar.rpc).toHaveBeenCalledWith('update_expense_category', { p_club_id: CLUB_ID, p_expense_id: EXPENSE_ID, p_category: 'cleaning' });
    });

    it('moves any Game Club expense into investments', async () => {
      const { rpc } = mockPatchSupabase({ ...baseExpense, payment_source: 'game_club' });
      expect((await patchBody({ category: 'investments' })).status).toBe(200);
      expect(rpc).toHaveBeenCalledWith('update_expense_category', { p_club_id: CLUB_ID, p_expense_id: EXPENSE_ID, p_category: 'investments' });
    });
  });
});
