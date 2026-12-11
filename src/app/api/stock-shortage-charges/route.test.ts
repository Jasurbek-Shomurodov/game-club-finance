import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
  sendTelegramMessage: vi.fn(),
  afterTasks: [] as Promise<unknown>[],
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
// after() needs a live request scope; run the task immediately and let tests await it.
vi.mock('next/server', () => ({ after: (task: () => unknown) => { mocks.afterTasks.push(Promise.resolve().then(task)); } }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', async (importOriginal) => ({
  isIsoDate: (await importOriginal<typeof import('@/lib/telegram/sendDailyFinanceReport')>()).isIsoDate,
  sendTelegramMessage: mocks.sendTelegramMessage,
}));

import { POST } from './route';

const CLUB = '290c5c33-9dfa-464a-a072-ef5a231f5308';
const REQUEST = '40c05af5-5a59-45ae-a891-19a18228a721';
const IZZAT = '50c05af5-5a59-45ae-a891-19a18228a722';
const AMIR = '60c05af5-5a59-45ae-a891-19a18228a723';
const COLA = '70c05af5-5a59-45ae-a891-19a18228a724';
const TEA = '80c05af5-5a59-45ae-a891-19a18228a725';
const STAFF = '-100777';

type RpcError = { message: string; code?: string; hint?: string };

function mockSupabase({ role = 'owner' as string | null, created = true, rpcError = null as RpcError | null, user = { id: 'u1', email: 'o@example.test', user_metadata: {} } as unknown } = {}) {
  const rpc = vi.fn((name: string) => {
    if (name === 'set_salary_record_telegram_message') return Promise.resolve({ error: null });
    if (rpcError) return Promise.resolve({ data: null, error: rpcError });
    return Promise.resolve({
      data: [
        { charge_id: 'c1', employee_id: IZZAT, salary_entry_id: 'e1', amount: 30000, created },
        { charge_id: 'c2', employee_id: AMIR, salary_entry_id: 'e2', amount: 12000, created },
      ],
      error: null,
    });
  });
  const reads: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
  const from = vi.fn((table: string) => {
    const read = { table, filters: [] as Array<[string, unknown]> };
    reads.push(read);
    const builder: Record<string, unknown> = {};
    builder.select = () => builder;
    builder.eq = (column: string, value: unknown) => { read.filters.push([column, value]); return builder; };
    builder.is = () => builder;
    builder.or = () => builder;
    builder.order = () => builder;
    builder.maybeSingle = () => Promise.resolve({
      data: table === 'club_memberships' ? (role ? { role } : null)
        : table === 'profiles' ? { full_name: 'Jasurbek' }
        : table === 'salary_employees' ? { name: read.filters.some(([, value]) => value === IZZAT) ? 'Izzat' : 'Amir' }
        : null,
      error: null,
    });
    builder.range = () => Promise.resolve({
      data: table === 'stock_shortage_charge_lines'
        ? [{ stock_date: '2026-12-08', product_id: COLA, units: 2 }, { stock_date: '2026-12-08', product_id: TEA, units: 1.5 }]
        : table === 'salary_entries'
          ? [
            { id: 'loan', employee_id: IZZAT, date: '2026-12-01', kind: 'payment', amount: 100000, is_loan: true, created_at: 't1' },
            { id: 'old', employee_id: IZZAT, date: '2026-12-03', kind: 'shortage_charge', amount: 20000, created_at: 't2' },
            { id: 'r1', employee_id: IZZAT, date: '2026-12-05', kind: 'loan_repayment', amount: 110000, loan_repaid_from: 'owner', created_at: 't3' },
            { id: 'e1', employee_id: IZZAT, date: '2026-12-08', kind: 'shortage_charge', amount: 30000, created_at: 't4' },
          ]
          : [],
      error: null,
    });
    return builder;
  });
  mocks.createClient.mockResolvedValue({ auth: { getUser: () => Promise.resolve({ data: { user } }) }, rpc, from });
  mocks.createServiceClient.mockReturnValue({
    from: (table: string) => {
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = () => builder;
      builder.maybeSingle = () => Promise.resolve({ data: table === 'club_showcases' ? { translations: { branch: { ru: 'Амир Темур' } } } : { name: 'Pixel Gaming' }, error: null });
      return builder;
    },
  });
  return { rpc, reads };
}

async function call(body: unknown) {
  const response = await POST(new Request('https://example.test/api/stock-shortage-charges', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  await Promise.all(mocks.afterTasks.splice(0));
  return response;
}

const charge = {
  clubId: CLUB,
  requestId: REQUEST,
  basis: 'sale',
  lines: [{ date: '2026-12-08', productId: COLA, units: 3 }, { date: '2026-12-08', productId: TEA, units: 2 }],
  shares: [{ employeeId: IZZAT, amount: 30000 }, { employeeId: AMIR, amount: 12000 }],
  comment: ' big count ',
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'token');
  vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', CLUB);
  vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', '-100club');
  vi.stubEnv('TELEGRAM_MAIN_STAFF_CHAT_ID', STAFF);
  mocks.sendTelegramMessage.mockResolvedValue({ result: { chat: { id: Number(STAFF) }, message_id: 9 } });
});

describe('POST /api/stock-shortage-charges', () => {
  it('refuses a signed-out caller', async () => {
    mockSupabase({ user: null });
    expect((await call(charge)).status).toBe(401);
  });

  it.each([
    ['a missing request id', { ...charge, requestId: undefined }],
    ['an unknown price basis', { ...charge, basis: 'retail' }],
    ['no lines', { ...charge, lines: [] }],
    ['a line twice', { ...charge, lines: [charge.lines[0], charge.lines[0]] }],
    ['zero units', { ...charge, lines: [{ ...charge.lines[0], units: 0 }] }],
    ['a share in fractions', { ...charge, shares: [{ employeeId: IZZAT, amount: 100.5 }] }],
    ['a person twice', { ...charge, shares: [charge.shares[0], charge.shares[0]] }],
    ['a long comment', { ...charge, comment: 'x'.repeat(201) }],
  ])('refuses %s', async (_label, body) => {
    const { rpc } = mockSupabase();
    expect((await call(body)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([['admin'], ['viewer'], [null]])('lets only the owner charge (%s refused)', async (role) => {
    const { rpc } = mockSupabase({ role });
    expect((await call(charge)).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('charges through the RPC and announces each person once in the staff group, with the branch', async () => {
    const { rpc } = mockSupabase();
    const response = await call(charge);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      created: true,
      charges: [
        { chargeId: 'c1', employeeId: IZZAT, salaryEntryId: 'e1', amount: 30000, created: true },
        { chargeId: 'c2', employeeId: AMIR, salaryEntryId: 'e2', amount: 12000, created: true },
      ],
    });
    expect(rpc).toHaveBeenCalledWith('charge_stock_shortage', {
      p_club_id: CLUB,
      p_request_id: REQUEST,
      p_basis: 'sale',
      p_lines: [{ date: '2026-12-08', product_id: COLA, units: 3 }, { date: '2026-12-08', product_id: TEA, units: 2 }],
      p_shares: [{ employee_id: IZZAT, amount: 30000 }, { employee_id: AMIR, amount: 12000 }],
      p_comment: 'big count',
    });
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(2);
    const first = mocks.sendTelegramMessage.mock.calls[0][0];
    expect(first.chatId).toBe(STAFF);
    expect(first.text.split('\n')).toEqual([
      '📦 Недостача бара на сотрудника · Амир Темур: Izzat',
      '💰 Сумма: 30 000 UZS (по цене продажи)',
      '🧾 3,5 шт. · 2 товара · 8 декабря',
      // Shortages only, never the loan, in a group the staff read: 10 000 left of the older charge and this one.
      '📉 Должен за недостачи: 40 000 UZS',
      '✍️ Jasurbek: big count',
    ]);
    // Remembered, so deleting the charge replies to its notice.
    expect(rpc).toHaveBeenCalledWith('set_salary_record_telegram_message', { p_club_id: CLUB, p_kind: 'entry', p_id: 'e1', p_chat_id: STAFF, p_message_id: 9 });
    expect(rpc).toHaveBeenCalledWith('set_salary_record_telegram_message', expect.objectContaining({ p_id: 'e2' }));
  });

  it('posts nothing for a retried request id', async () => {
    mockSupabase({ created: false });
    const response = await call(charge);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ created: false });
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('falls back to the club group, without a branch, when there is no staff group', async () => {
    vi.stubEnv('TELEGRAM_MAIN_STAFF_CHAT_ID', '');
    mockSupabase();
    await call(charge);
    expect(mocks.sendTelegramMessage.mock.calls[0][0].chatId).toBe('-100club');
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text.split('\n')[0]).toBe('📦 Недостача бара на сотрудника: Izzat');
  });

  it('still answers when Telegram fails', async () => {
    mockSupabase();
    mocks.sendTelegramMessage.mockRejectedValue(new Error('down'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await call(charge)).status).toBe(200);
    error.mockRestore();
  });

  it.each([
    [{ message: 'x', code: '23514', hint: 'shortage_overcharged' }, 422, 'overcharged'],
    [{ message: 'x', code: '23514', hint: 'not_a_shortage' }, 422, 'not_a_shortage'],
    [{ message: 'x', code: '23514', hint: 'shortage_shares_too_large' }, 422, 'shares_too_large'],
    [{ message: 'x', code: '23514', hint: 'shortage_share_too_small' }, 422, 'share_too_small'],
    [{ message: 'x', code: '23514', hint: 'employee_not_active' }, 422, 'employee_not_active'],
    [{ message: 'Only a club owner can charge a shortage to an employee.', code: '42501' }, 403, 'forbidden'],
    [{ message: 'This request has already been used for a different entry.', code: 'P0001' }, 409, 'request_conflict'],
    [{ message: 'Employee does not belong to this club.', code: 'P0001' }, 404, 'employee_not_found'],
    [{ message: 'Could not find the function public.charge_stock_shortage', code: 'PGRST202' }, 503, 'migration_required'],
  ])('maps a refused charge to a stable code and sends nothing (%o)', async (rpcError, status, failure) => {
    mockSupabase({ rpcError });
    const response = await call(charge);
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ failure });
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });
});
