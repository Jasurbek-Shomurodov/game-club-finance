import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), createServiceClient: vi.fn(), sendTelegramMessage: vi.fn(), recollect: vi.fn(async () => []), afterTasks: [] as Promise<unknown>[], employeeFigures: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
// The balance the payment guard reads (SAL-R39): the page's use case, tested on its own and on the level-2 club.
vi.mock('@/lib/usecases/salaries', () => ({ loadSalaryEmployeeFiguresToday: mocks.employeeFigures }));
vi.mock('@/lib/closedDayCollect', () => ({ recollectClosedDaysAndNotify: mocks.recollect }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
// after() needs a live request scope; run the task immediately and let tests await it.
vi.mock('next/server', () => ({ after: (task: () => unknown) => { mocks.afterTasks.push(Promise.resolve().then(task)); } }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', () => ({ sendTelegramMessage: mocks.sendTelegramMessage }));

import { POST } from './route';

const CLUB = '290c5c33-9dfa-464a-a072-ef5a231f5308';
const EMPLOYEE = '40c05af5-5a59-45ae-a891-19a18228a721';
const REQUEST = '50c05af5-5a59-45ae-a891-19a18228a722';

function mockSupabase({ user = { id: 'u1', email: 'o@example.test', user_metadata: {} } as unknown, rpcError = null as { message: string; code?: string } | null, existingEntry = false, withStatus = true, withAdvance = true, withLoan = true, withPaidFrom = true, isAdvance = false, isLoan = false, missingAdvanceColumn = false, coordinates = null as Record<string, unknown> | null, entryKind = 'bonus', showcase = { translations: { branch: { ru: 'Амир Темур', en: 'Amir Temur' } } } as Record<string, unknown> | null, rateVersions = [{ id: 'rate-0', created_at: 't0' }, { id: 'rate-1', created_at: 't1' }], paymentExpense = null as Record<string, unknown> | null, deletedAt = null as string | null, startHour = null as number | null, canEdit = true as boolean | null, accessError = null as { message: string; code?: string } | null } = {}) {
  let rateRead = 0;
  const rpc = vi.fn((name: string) => {
    // The payroll RPCs' permission check, read before the balance guard (SAL-R39).
    if (name === 'current_user_can_access_club_feature') return Promise.resolve({ data: accessError ? null : canEdit, error: accessError });
    if (name === 'record_salary_advance_with_status') {
      if (!withAdvance) return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.record_salary_advance_with_status' } });
      return Promise.resolve(rpcError ? { data: null, error: rpcError } : { data: [{ entry_id: REQUEST, created: !existingEntry }], error: null });
    }
    if (name === 'record_salary_payment_paid_from_with_status') {
      if (!withPaidFrom) return Promise.resolve({ data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name}` } });
      return Promise.resolve(rpcError ? { data: null, error: rpcError } : { data: [{ entry_id: REQUEST, created: !existingEntry }], error: null });
    }
    if (name === 'record_employee_loan_with_status' || name === 'record_employee_loan_repayment_with_status') {
      if (!withLoan) return Promise.resolve({ data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name}` } });
      return Promise.resolve(rpcError ? { data: null, error: rpcError } : { data: [{ entry_id: REQUEST, created: !existingEntry }], error: null });
    }
    if (name !== 'record_salary_entry_with_status') return Promise.resolve({ error: rpcError });
    if (!withStatus) return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.record_salary_entry_with_status' } });
    return Promise.resolve(rpcError ? { data: null, error: rpcError } : { data: [{ entry_id: REQUEST, created: !existingEntry }], error: null });
  });
  const from = vi.fn((table: string) => {
    const result = table === 'profiles' ? { full_name: 'Owner Name' }
      : table === 'salary_employees' ? { id: EMPLOYEE, name: 'Izzat' }
      : table === 'salary_rates' ? rateVersions[Math.min(rateRead++, rateVersions.length - 1)]
      : table === 'expenses' ? paymentExpense
      : table === 'clubs' ? (startHour === null ? null : { business_day_start_hour: startHour }) : null;
    const builder: Record<string, unknown> = {};
    let columns = '';
    builder.select = (selected: string) => { columns = selected; return builder; };
    builder.is = () => builder;
    builder.order = () => builder;
    builder.limit = () => builder;
    builder.eq = () => builder;
    builder.maybeSingle = () => Promise.resolve(table === 'salary_entries' && missingAdvanceColumn && columns.includes('is_advance')
      ? { data: null, error: { code: '42703', message: 'column salary_entries.is_advance does not exist' } }
      : {
        data: columns.startsWith('telegram_') ? coordinates
          : table === 'salary_entries' ? (existingEntry ? { id: REQUEST, kind: entryKind, amount: 100, date: '2026-10-01', deleted_at: deletedAt, ...(missingAdvanceColumn ? {} : { is_advance: isAdvance, is_loan: isLoan }) } : null) : result,
        error: null,
      });
    return builder;
  });
  mocks.createClient.mockResolvedValue({ auth: { getUser: () => Promise.resolve({ data: { user } }) }, rpc, from });
  // The branch label is read with the service client, so it does not depend on the caller's showcase access.
  const serviceReads: Array<{ table: string; columns: string; filters: Array<[string, unknown]> }> = [];
  mocks.createServiceClient.mockReturnValue({
    from: (table: string) => {
      const read = { table, columns: '', filters: [] as Array<[string, unknown]> };
      serviceReads.push(read);
      const builder: Record<string, unknown> = {};
      builder.select = (columns: string) => { read.columns = columns; return builder; };
      builder.eq = (column: string, value: unknown) => { read.filters.push([column, value]); return builder; };
      builder.maybeSingle = () => Promise.resolve({ data: table === 'club_showcases' ? showcase : table === 'clubs' ? { name: 'Pixel Gaming' } : null, error: null });
      return builder;
    },
  });
  return { rpc, serviceReads };
}

const post = async (body: unknown) => {
  const response = await POST(new Request('https://example.test/api/salaries', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  await Promise.all(mocks.afterTasks.splice(0));
  return response;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'token');
  vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', CLUB);
  vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', '-100123');
  mocks.sendTelegramMessage.mockResolvedValue({ result: { chat: { id: -100123 }, message_id: 7 } });
  // Owed more than any payment below, unless a test says otherwise.
  mocks.employeeFigures.mockResolvedValue({ maxPayment: 100_000_000, balance: 100_000_000 });
});

describe('POST /api/salaries', () => {
  it('rejects anonymous callers and malformed bodies', async () => {
    mockSupabase({ user: null });
    expect((await post({ action: 'set_active', clubId: CLUB, employeeId: EMPLOYEE, active: false })).status).toBe(401);
    mockSupabase();
    expect((await post({ action: 'change_term', clubId: CLUB, employeeId: EMPLOYEE, kind: 'kpi', amount: 'x' })).status).toBe(400);
    expect((await post({ action: 'nope', clubId: CLUB, employeeId: EMPLOYEE })).status).toBe(400);
  });

  it('changes KPI and notifies the club group', async () => {
    const { rpc } = mockSupabase();
    const response = await post({ action: 'change_term', clubId: CLUB, employeeId: EMPLOYEE, kind: 'kpi', amount: 5 });
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('change_salary_term', expect.objectContaining({ p_kind: 'kpi', p_amount: 5, p_salary_type: null }));
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ chatId: '-100123', text: expect.stringContaining('KPI 5%') }));
    expect((await response.json()).notificationQueued).toBe(true);
  });

  it('locks Game Club income KPI to the Game Club pool and rejects unknown bases', async () => {
    const { rpc } = mockSupabase();
    const response = await post({ action: 'change_term', clubId: CLUB, employeeId: EMPLOYEE, kind: 'kpi', amount: 10, kpiBasis: 'game_club_income', kpiGameClub: true, kpiBar: true });
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('change_salary_term', expect.objectContaining({ p_kpi_basis: 'game_club_income', p_kpi_game_club: true, p_kpi_bar: false }));
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('от дохода игрового клуба') }));
    expect((await post({ action: 'change_term', clubId: CLUB, employeeId: EMPLOYEE, kind: 'kpi', amount: 10, kpiBasis: 'revenue' })).status).toBe(400);
  });

  it('changes a job title and announces it once', async () => {
    const { rpc } = mockSupabase();
    const response = await post({ action: 'change_role', clubId: CLUB, employeeId: EMPLOYEE, jobTitle: 'Admin' });
    expect(await response.json()).toEqual({ ok: true, notificationQueued: true });
    expect(rpc).toHaveBeenCalledWith('change_salary_employee_role', { p_club_id: CLUB, p_employee_id: EMPLOYEE, p_job_title: 'Admin' });
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toMatch(/^🏷 Новая должность: Izzat\nАдмин · /);
    expect((await post({ action: 'change_role', clubId: CLUB, employeeId: EMPLOYEE, jobTitle: ' ' })).status).toBe(400);
  });

  it('uses the activate and deactivate functions', async () => {
    const { rpc: activate } = mockSupabase();
    await post({ action: 'set_active', clubId: CLUB, employeeId: EMPLOYEE, active: true });
    const { rpc: deactivate } = mockSupabase();
    await post({ action: 'set_active', clubId: CLUB, employeeId: EMPLOYEE, active: false });
    const names = (rpc: typeof activate) => rpc.mock.calls.map(([name]) => name).filter((name) => name !== 'set_salary_record_telegram_message');
    expect([...names(activate), ...names(deactivate)]).toEqual(['activate_salary_employee', 'deactivate_salary_employee']);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(2);
  });

  it('announces nothing when activating or deactivating changed nothing (SAL-R49)', async () => {
    // Activating an active employee leaves the newest rate as it was.
    const same = { id: 'rate-0', created_at: 't0' };
    mockSupabase({ rateVersions: [same, same] });
    const response = await post({ action: 'set_active', clubId: CLUB, employeeId: EMPLOYEE, active: true });
    expect(response.status).toBe(200);
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    mockSupabase({ rateVersions: [same, same] });
    await post({ action: 'set_active', clubId: CLUB, employeeId: EMPLOYEE, active: false });
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('passes the chosen deactivation date on and announces it', async () => {
    const { rpc } = mockSupabase();
    await post({ action: 'set_active', clubId: CLUB, employeeId: EMPLOYEE, active: false, date: '2026-11-15' });
    expect(rpc).toHaveBeenCalledWith('deactivate_salary_employee', { p_club_id: CLUB, p_employee_id: EMPLOYEE, p_date: '2026-11-15' });
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('С 15 ноября') }));
    expect((await post({ action: 'set_active', clubId: CLUB, employeeId: EMPLOYEE, active: false, date: 'soon' })).status).toBe(400);
  });

  it('dates an undated notice with the club\'s business date, not the calendar day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      // 03:00 in Tashkent on 12 December: a club whose day starts at 06:00 is still on 11 December.
      vi.setSystemTime(new Date('2026-12-11T22:00:00Z'));
      mockSupabase({ startHour: 6 });
      await post({ action: 'set_active', clubId: CLUB, employeeId: EMPLOYEE, active: false });
      expect(mocks.sendTelegramMessage).toHaveBeenLastCalledWith(expect.objectContaining({ text: expect.stringContaining('С 11 декабря') }));
      mockSupabase({ startHour: 0 });
      await post({ action: 'set_active', clubId: CLUB, employeeId: EMPLOYEE, active: false });
      expect(mocks.sendTelegramMessage).toHaveBeenLastCalledWith(expect.objectContaining({ text: expect.stringContaining('С 12 декабря') }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('deletes an employee with a reason and announces it', async () => {
    const { rpc } = mockSupabase();
    const response = await post({ action: 'delete_employee', clubId: CLUB, employeeId: EMPLOYEE, reason: 'Left the club' });
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('delete_salary_employee', { p_club_id: CLUB, p_employee_id: EMPLOYEE, p_reason: 'Left the club' });
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('Сотрудник удалён') }));
    expect((await post({ action: 'delete_employee', clubId: CLUB, employeeId: EMPLOYEE, reason: '  ' })).status).toBe(400);
  });

  it('sends a payment notification once, and not for a retried request id', async () => {
    const entry = { action: 'record_entry', clubId: CLUB, employeeId: EMPLOYEE, requestId: REQUEST, date: '2026-10-01', kind: 'payment', amount: 100000, comment: '', paymentMethod: 'cash', paymentSource: 'bar' };
    mockSupabase();
    await post(entry);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    const { rpc } = mockSupabase({ existingEntry: true });
    await post(entry);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('record_salary_entry_with_status', expect.objectContaining({ p_request_id: REQUEST }));
  });

  describe('a payment never goes above the balance (SAL-R39)', () => {
    const payment = { action: 'record_entry', clubId: CLUB, employeeId: EMPLOYEE, requestId: REQUEST, date: '2026-12-14', kind: 'payment', amount: 2_433_652, comment: '', paymentMethod: 'terminal', paymentSource: 'game_club' };
    const owed = (maxPayment: number) => mocks.employeeFigures.mockResolvedValue({ maxPayment, balance: maxPayment });
    const recordRpcs = (rpc: ReturnType<typeof mockSupabase>['rpc']) => rpc.mock.calls.map(([name]) => name)
      .filter((name) => name !== 'set_salary_record_telegram_message' && name !== 'current_user_can_access_club_feature');

    it('refuses a payment above the balance with the allowed figure, before anything is written', async () => {
      owed(2_433_651);
      const { rpc } = mockSupabase();
      const response = await post(payment);
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: expect.any(String), code: 'PAYMENT_ABOVE_BALANCE', max: 2_433_651 });
      expect(recordRpcs(rpc)).toEqual([]);
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('reads the balance with the caller\'s own client, as the page does', async () => {
      owed(2_433_651);
      mockSupabase();
      await post(payment);
      const caller = await mocks.createClient.mock.results[0].value;
      expect(mocks.employeeFigures).toHaveBeenCalledWith(caller, CLUB, EMPLOYEE);
    });

    it('records the exact balance', async () => {
      owed(2_433_652);
      const { rpc } = mockSupabase();
      expect((await post(payment)).status).toBe(200);
      expect(recordRpcs(rpc)).toEqual(['record_salary_entry_with_status']);
    });

    it('checks a payment from collected money or the reserve too', async () => {
      owed(1_000);
      for (const paidFrom of ['collected', 'reserve']) {
        const { rpc } = mockSupabase();
        const response = await post({ ...payment, paidFrom });
        expect((await response.json()).code).toBe('PAYMENT_ABOVE_BALANCE');
        expect(recordRpcs(rpc)).toEqual([]);
      }
    });

    it('leaves an advance and a loan alone, above the balance as before', async () => {
      owed(0);
      const { rpc } = mockSupabase();
      expect((await post({ ...payment, kind: 'advance' })).status).toBe(200);
      expect((await post({ ...payment, kind: 'loan' })).status).toBe(200);
      expect(mocks.employeeFigures).not.toHaveBeenCalled();
      expect(recordRpcs(rpc)).toEqual(['record_salary_advance_with_status', 'record_employee_loan_with_status']);
    });

    it('answers a retried request id that was already recorded as before, without reading the balance', async () => {
      // The first try paid the balance: what is read now would refuse the retry.
      owed(0);
      const { rpc } = mockSupabase({ existingEntry: true });
      expect((await post(payment)).status).toBe(200);
      expect(mocks.employeeFigures).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenCalledWith('record_salary_entry_with_status', expect.objectContaining({ p_request_id: REQUEST }));
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('caps a debt repayment taken from salary at the balance, and not one handed to the owner', async () => {
      const repayment = { action: 'record_entry', clubId: CLUB, employeeId: EMPLOYEE, requestId: REQUEST, date: '2026-12-14', kind: 'loan_repayment', amount: 60_000, comment: '', repaidFrom: 'salary' };
      owed(50_000);
      const refused = mockSupabase();
      const response = await post(repayment);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'PAYMENT_ABOVE_BALANCE', max: 50_000 });
      expect(recordRpcs(refused.rpc)).toEqual([]);

      const { rpc } = mockSupabase();
      expect((await post({ ...repayment, repaidFrom: 'owner' })).status).toBe(200);
      expect(recordRpcs(rpc)).toEqual(['record_employee_loan_repayment_with_status']);
      expect(mocks.employeeFigures).toHaveBeenCalledOnce();
    });

    it('refuses with the database\'s own code when the balance cannot be read, and records nothing', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      mocks.employeeFigures.mockRejectedValue({ code: '42501', message: 'Not authorized for this club payroll.' });
      const { rpc } = mockSupabase();
      const response = await post(payment);
      expect(response.status).toBe(403);
      expect((await response.json()).code).toBe('FORBIDDEN');
      expect(recordRpcs(rpc)).toEqual([]);

      mocks.employeeFigures.mockRejectedValue(new Error('network down'));
      const failed = await post(payment);
      expect(failed.status).toBe(500);
      expect((await failed.json()).code).toBe('SERVER_ERROR');
    });

    it('refuses a member without salary editing, or a non-member, as the RPC would (FORBIDDEN), reading nothing of the payroll', async () => {
      owed(0);
      // `current_user_can_access_club_feature` is false for both: no salaries feature, or no membership at all.
      const { rpc } = mockSupabase({ canEdit: false });
      const response = await post(payment);
      expect(response.status).toBe(403);
      expect((await response.json()).code).toBe('FORBIDDEN');
      expect(rpc).toHaveBeenCalledWith('current_user_can_access_club_feature', { p_club_id: CLUB, p_feature_key: 'salaries' });
      expect(mocks.employeeFigures).not.toHaveBeenCalled();
      expect(recordRpcs(rpc)).toEqual([]);
      // A null answer (no row) is no access either.
      const none = mockSupabase({ canEdit: null });
      expect((await post({ ...payment, kind: 'loan_repayment', repaidFrom: 'salary', paymentMethod: undefined, paymentSource: undefined })).status).toBe(403);
      expect(recordRpcs(none.rpc)).toEqual([]);
    });

    it('maps a failed permission check like any database error, and records nothing', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { rpc } = mockSupabase({ accessError: { message: 'connection reset', code: '08006' } });
      const response = await post(payment);
      expect(response.status).toBe(500);
      expect((await response.json()).code).toBe('SERVER_ERROR');
      expect(mocks.employeeFigures).not.toHaveBeenCalled();
      expect(recordRpcs(rpc)).toEqual([]);
    });

    it('checks the permission once and then guards as before for a salary editor', async () => {
      owed(2_433_652);
      const { rpc } = mockSupabase({ canEdit: true });
      expect((await post(payment)).status).toBe(200);
      expect(rpc.mock.calls.filter(([name]) => name === 'current_user_can_access_club_feature')).toHaveLength(1);
      expect(mocks.employeeFigures).toHaveBeenCalledOnce();
    });

    it('lets the RPC refuse an employee the club does not have', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      mocks.employeeFigures.mockResolvedValue(null);
      mockSupabase({ rpcError: { message: 'Employee does not belong to this club.', code: 'P0001' } });
      expect((await (await post(payment)).json()).code).toBe('NOT_FOUND');
    });
  });

  describe('advances', () => {
    const advance = { action: 'record_entry', clubId: CLUB, employeeId: EMPLOYEE, requestId: REQUEST, date: '2026-10-01', kind: 'advance', amount: 900000, comment: 'Before payday', paymentMethod: 'cash', paymentSource: 'game_club' };

    it('records an advance through its own RPC and announces it in the club group', async () => {
      const { rpc } = mockSupabase();
      const response = await post(advance);
      expect(response.status).toBe(200);
      expect(rpc).toHaveBeenCalledWith('record_salary_advance_with_status', {
        p_club_id: CLUB, p_employee_id: EMPLOYEE, p_request_id: REQUEST, p_date: '2026-10-01',
        p_amount: 900000, p_comment: 'Before payday', p_payment_method: 'cash', p_payment_source: 'game_club',
      });
      expect(rpc).not.toHaveBeenCalledWith('record_salary_entry_with_status', expect.anything());
      expect(mocks.sendTelegramMessage).toHaveBeenCalledOnce();
      const { chatId, text } = mocks.sendTelegramMessage.mock.calls[0][0];
      expect(chatId).toBe('-100123');
      expect(text.split('\n')).toEqual(['💸 Аванс Izzat: 900 000 UZS', 'Игровой клуб · Наличные · 1 октября', 'Owner Name: Before payday']);
      expect(rpc).toHaveBeenCalledWith('set_salary_record_telegram_message', expect.objectContaining({ p_kind: 'entry', p_id: REQUEST }));
    });

    it('does not announce a retried advance', async () => {
      mockSupabase({ existingEntry: true });
      expect((await post(advance)).status).toBe(200);
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('refuses an advance with a stable code before migration 197, never recording a plain payment', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { rpc } = mockSupabase({ withAdvance: false });
      const response = await post(advance);
      expect(response.status).toBe(409);
      expect((await response.json()).code).toBe('ADVANCE_UNAVAILABLE');
      expect(rpc.mock.calls.map(([name]) => name)).toEqual(['record_salary_advance_with_status']);
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('maps a request id already used for a plain payment to a conflict', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      mockSupabase({ rpcError: { message: 'This request has already been used for a different entry.', code: 'P0001' } });
      const response = await post(advance);
      expect(response.status).toBe(409);
      expect((await response.json()).code).toBe('REQUEST_CONFLICT');
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('names a deleted advance in the club group, and a payment before migration 197', async () => {
      const deletion = { action: 'delete_record', clubId: CLUB, employeeId: EMPLOYEE, recordId: REQUEST, kind: 'entry', reason: 'Wrong person' };
      mockSupabase({ existingEntry: true, entryKind: 'payment', isAdvance: true });
      await post(deletion);
      expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ chatId: '-100123', text: expect.stringContaining('🗑 Удалён аванс Izzat') }));

      mocks.sendTelegramMessage.mockClear();
      const { rpc } = mockSupabase({ existingEntry: true, entryKind: 'payment', missingAdvanceColumn: true });
      expect((await post(deletion)).status).toBe(200);
      expect(rpc).toHaveBeenCalledWith('delete_salary_record', expect.objectContaining({ p_id: REQUEST }));
      expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('🗑 Удалена зарплата Izzat') }));
    });
  });

  describe('employee loans', () => {
    const loan = { action: 'record_entry', clubId: CLUB, employeeId: EMPLOYEE, requestId: REQUEST, date: '2026-10-01', kind: 'loan', amount: 9000000, comment: 'Until January', paymentMethod: 'cash', paymentSource: 'bar' };
    const repayment = { action: 'record_entry', clubId: CLUB, employeeId: EMPLOYEE, requestId: REQUEST, date: '2026-10-05', kind: 'loan_repayment', amount: 1000000, comment: '', repaidFrom: 'salary' };

    it('records a loan through its own RPC and announces it in the club group', async () => {
      const { rpc } = mockSupabase();
      expect((await post(loan)).status).toBe(200);
      expect(rpc).toHaveBeenCalledWith('record_employee_loan_with_status', {
        p_club_id: CLUB, p_employee_id: EMPLOYEE, p_request_id: REQUEST, p_date: '2026-10-01',
        p_amount: 9000000, p_comment: 'Until January', p_payment_method: 'cash', p_payment_source: 'bar',
      });
      expect(rpc).not.toHaveBeenCalledWith('record_salary_entry_with_status', expect.anything());
      const { chatId, text } = mocks.sendTelegramMessage.mock.calls[0][0];
      expect(chatId).toBe('-100123');
      expect(text.split('\n')).toEqual(['🤝 Заём сотруднику Izzat: 9 000 000 UZS', 'Бар · Наличные · 1 октября', 'Owner Name: Until January']);
    });

    it('records a repayment with how it came back, and no payment method', async () => {
      const { rpc } = mockSupabase();
      expect((await post(repayment)).status).toBe(200);
      expect(rpc).toHaveBeenCalledWith('record_employee_loan_repayment_with_status', {
        p_club_id: CLUB, p_employee_id: EMPLOYEE, p_request_id: REQUEST, p_date: '2026-10-05',
        p_amount: 1000000, p_comment: '', p_repaid_from: 'salary',
      });
      expect(mocks.sendTelegramMessage.mock.calls[0][0].text.split('\n').slice(0, 2)).toEqual(['↩️ Возврат долга Izzat: 1 000 000 UZS', 'удержано из зарплаты · 5 октября']);
    });

    it('rejects a repayment without its source and a source on another kind', async () => {
      const { rpc } = mockSupabase();
      expect((await post({ ...repayment, repaidFrom: undefined })).status).toBe(400);
      expect((await post({ ...repayment, repaidFrom: 'till' })).status).toBe(400);
      expect((await post({ ...loan, repaidFrom: 'owner' })).status).toBe(400);
      expect(rpc).not.toHaveBeenCalled();
    });

    it('does not announce a retried loan', async () => {
      mockSupabase({ existingEntry: true });
      expect((await post(loan)).status).toBe(200);
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('refuses with a stable code before migration 209, never recording a plain payment', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { rpc } = mockSupabase({ withLoan: false });
      for (const body of [loan, repayment]) {
        const response = await post(body);
        expect(response.status).toBe(409);
        expect((await response.json()).code).toBe('LOAN_UNAVAILABLE');
      }
      // The repayment is taken from salary: the payroll permission check runs before its balance guard (SAL-R39).
      expect(rpc.mock.calls.map(([name]) => name)).toEqual(['record_employee_loan_with_status', 'current_user_can_access_club_feature', 'record_employee_loan_repayment_with_status']);
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('maps the database refusals to stable codes', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      mockSupabase({ rpcError: { message: 'Loan repayment is above the loan left: 5 of 1.', code: 'P0001', hint: 'loan_repayment_too_large' } as never });
      const tooLarge = await post(repayment);
      expect(tooLarge.status).toBe(409);
      expect((await tooLarge.json()).code).toBe('LOAN_REPAYMENT_TOO_LARGE');

      mockSupabase({ existingEntry: true, entryKind: 'payment', isLoan: true, rpcError: { message: 'This loan has repayments: delete them first.', code: 'P0001', hint: 'loan_has_repayments' } as never });
      const guarded = await post({ action: 'delete_record', clubId: CLUB, employeeId: EMPLOYEE, recordId: REQUEST, kind: 'entry', reason: 'Wrong person' });
      expect(guarded.status).toBe(409);
      expect((await guarded.json()).code).toBe('LOAN_HAS_REPAYMENTS');
    });

    it('names a deleted loan and a deleted repayment in the club group', async () => {
      const deletion = { action: 'delete_record', clubId: CLUB, employeeId: EMPLOYEE, recordId: REQUEST, kind: 'entry', reason: 'Wrong person' };
      mockSupabase({ existingEntry: true, entryKind: 'payment', isLoan: true });
      await post(deletion);
      expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ chatId: '-100123', text: expect.stringContaining('🗑 Удалён заём Izzat') }));
      mocks.sendTelegramMessage.mockClear();
      mockSupabase({ existingEntry: true, entryKind: 'loan_repayment' });
      await post(deletion);
      expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('🗑 Удалён возврат долга Izzat') }));
    });
  });

  describe('paid from the reserve or collected money (212)', () => {
    const payment = { action: 'record_entry', clubId: CLUB, employeeId: EMPLOYEE, requestId: REQUEST, date: '2026-10-01', kind: 'payment', amount: 500000, comment: '', paymentMethod: 'cash', paymentSource: 'game_club' };
    const params = { p_club_id: CLUB, p_employee_id: EMPLOYEE, p_request_id: REQUEST, p_date: '2026-10-01', p_amount: 500000, p_comment: '' };

    it('records a payment, an advance and a loan through the paid-from RPC, never a till RPC', async () => {
      for (const kind of ['payment', 'advance', 'loan'] as const) {
        const { rpc } = mockSupabase();
        expect((await post({ ...payment, kind, paidFrom: 'collected', paymentMethod: 'terminal' })).status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('record_salary_payment_paid_from_with_status', {
          ...params, p_payment_method: 'terminal', p_payment_source: 'game_club', p_kind: kind, p_paid_from: 'collected',
        });
        expect(rpc.mock.calls.map(([name]) => name).filter((name) => name.startsWith('record_'))).toEqual(['record_salary_payment_paid_from_with_status']);
      }
    });

    it('refuses a till retry whose request id already holds a payment from the reserve or collected money', async () => {
      for (const kind of ['payment', 'advance', 'loan'] as const) {
        for (const paidFrom of ['paid_from_reserve', 'paid_from_collected']) {
          mockSupabase({ existingEntry: true, entryKind: 'payment', paymentExpense: { date: '2026-10-01', paid_from_reserve: false, paid_from_collected: false, [paidFrom]: true } });
          const response = await post({ ...payment, kind });
          expect(response.status).toBe(409);
          expect((await response.json()).code).toBe('REQUEST_CONFLICT');
        }
      }
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
      // The same retry of a till payment is still answered once, with no second notice.
      mockSupabase({ existingEntry: true, entryKind: 'payment', paymentExpense: { date: '2026-10-01', paid_from_reserve: false, paid_from_collected: false } });
      expect((await post(payment)).status).toBe(200);
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('stores a reserve payment as Game Club cash and announces it as the reserve\'s', async () => {
      const { rpc } = mockSupabase();
      expect((await post({ ...payment, kind: 'advance', paidFrom: 'reserve', paymentMethod: 'terminal', paymentSource: 'bar' })).status).toBe(200);
      expect(rpc).toHaveBeenCalledWith('record_salary_payment_paid_from_with_status', {
        ...params, p_payment_method: 'cash', p_payment_source: 'game_club', p_kind: 'advance', p_paid_from: 'reserve',
      });
      expect(mocks.sendTelegramMessage.mock.calls[0][0].text.split('\n').slice(0, 2)).toEqual(['💸 Аванс Izzat: 500 000 UZS', 'Резерв · Сумы · 1 октября']);
    });

    it('announces collected bar money in cash, and not a retried payment', async () => {
      mockSupabase();
      expect((await post({ ...payment, kind: 'loan', paidFrom: 'collected', paymentSource: 'bar' })).status).toBe(200);
      expect(mocks.sendTelegramMessage.mock.calls[0][0].text.split('\n')[1]).toBe('Бар · из собранных денег · Наличные · 1 октября');
      mocks.sendTelegramMessage.mockClear();
      mockSupabase({ existingEntry: true });
      expect((await post({ ...payment, paidFrom: 'reserve' })).status).toBe(200);
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('rejects a source on an entry that pays nothing, dollars from the reserve, and collected money in a method it does not hold', async () => {
      const { rpc } = mockSupabase();
      for (const body of [
        { ...payment, paidFrom: 'owner' },
        { ...payment, kind: 'bonus', paidFrom: 'reserve' },
        { ...payment, paidFrom: 'reserve', paymentMethod: 'usd' },
        { ...payment, paidFrom: 'collected', paymentSource: 'bar', paymentMethod: 'terminal' },
        { ...payment, paidFrom: 'collected', paymentMethod: 'usd' },
        { ...payment, paidFrom: 'collected', paymentSource: 'reserve' },
      ]) expect((await post(body)).status, JSON.stringify(body)).toBe(400);
      expect(rpc).not.toHaveBeenCalled();
    });

    it('refuses with a stable code before migration 212, never paying from the till', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { rpc } = mockSupabase({ withPaidFrom: false });
      const response = await post({ ...payment, paidFrom: 'reserve' });
      expect(response.status).toBe(409);
      expect((await response.json()).code).toBe('PAID_FROM_UNAVAILABLE');
      expect(rpc.mock.calls.map(([name]) => name)).toEqual(['current_user_can_access_club_feature', 'record_salary_payment_paid_from_with_status']);
    });

    it('maps the reserve and collected-money refusals to stable codes', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      for (const [error, code, status] of [
        [{ message: 'Only a club owner can spend the reserve.', code: '42501' }, 'RESERVE_OWNER_ONLY', 403],
        [{ message: 'The reserve holds less than this purchase.', code: '23514', hint: 'reserve_insufficient' }, 'RESERVE_INSUFFICIENT', 409],
        [{ message: 'Collection access is required to pay from collected money.', code: '42501' }, 'COLLECTION_FORBIDDEN', 403],
        [{ message: 'Insufficient collected money: cash would be negative by 5', code: 'P0001', hint: 'COLLECTED_INSUFFICIENT' }, 'COLLECTED_INSUFFICIENT', 409],
        [{ message: 'This request has already been used for a different entry.', code: 'P0001' }, 'REQUEST_CONFLICT', 409],
      ] as const) {
        mockSupabase({ rpcError: error as never });
        const response = await post({ ...payment, paidFrom: 'reserve' });
        expect(response.status).toBe(status);
        expect((await response.json()).code).toBe(code);
      }
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });
  });

  it('falls back to a lookup and the original RPC before migration 077', async () => {
    const entry = { action: 'record_entry', clubId: CLUB, employeeId: EMPLOYEE, requestId: REQUEST, date: '2026-10-01', kind: 'bonus', amount: 100, comment: '' };
    const { rpc } = mockSupabase({ withStatus: false });
    expect((await post(entry)).status).toBe(200);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['record_salary_entry_with_status', 'record_salary_entry', 'set_salary_record_telegram_message']);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    mockSupabase({ withStatus: false, existingEntry: true });
    await post(entry);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
  });

  it('records a "did not come" day only with a zero amount', async () => {
    const absence = { action: 'record_entry', clubId: CLUB, employeeId: EMPLOYEE, requestId: REQUEST, date: '2026-10-01', kind: 'absence', amount: 0, comment: '' };
    const { rpc } = mockSupabase();
    expect((await post(absence)).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('record_salary_entry_with_status', expect.objectContaining({ p_kind: 'absence', p_amount: 0, p_payment_method: null }));
    expect((await post({ ...absence, amount: 100 })).status).toBe(400);
    expect((await post({ ...absence, kind: 'bonus' })).status).toBe(400);
  });

  it('deletes records through the audited RPC', async () => {
    const { rpc } = mockSupabase();
    const response = await post({ action: 'delete_record', clubId: CLUB, employeeId: EMPLOYEE, recordId: REQUEST, kind: 'entry', reason: '  Paid twice  ' });
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('delete_salary_record', { p_club_id: CLUB, p_id: REQUEST, p_kind: 'entry', p_reason: 'Paid twice' });
    expect((await post({ action: 'delete_record', clubId: CLUB, employeeId: EMPLOYEE, recordId: REQUEST, kind: 'employee', reason: 'x' })).status).toBe(400);
  });

  it('announces nothing when the record was already deleted (SAL-R49)', async () => {
    const { rpc } = mockSupabase({ existingEntry: true, entryKind: 'payment', deletedAt: '2026-12-12T10:00:00Z' });
    const response = await post({ action: 'delete_record', clubId: CLUB, employeeId: EMPLOYEE, recordId: REQUEST, kind: 'entry', reason: 'Paid twice' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, notificationQueued: false });
    expect(rpc).toHaveBeenCalledWith('delete_salary_record', expect.objectContaining({ p_id: REQUEST }));
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    expect(mocks.recollect).not.toHaveBeenCalled();
  });

  it('falls back to the reasonless RPC before migration 089', async () => {
    const { rpc } = mockSupabase();
    rpc.mockImplementationOnce(() => Promise.resolve({ error: { code: 'PGRST202', message: 'Could not find the function public.delete_salary_record' } }));
    const response = await post({ action: 'delete_record', clubId: CLUB, employeeId: EMPLOYEE, recordId: REQUEST, kind: 'entry', reason: 'Paid twice' });
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith('delete_salary_record', { p_club_id: CLUB, p_id: REQUEST, p_kind: 'entry' });
  });

  it('requires a deletion reason', async () => {
    const { rpc } = mockSupabase();
    for (const reason of [undefined, '', '   ', 'x'.repeat(501)]) {
      const response = await post({ action: 'delete_record', clubId: CLUB, employeeId: EMPLOYEE, recordId: REQUEST, kind: 'entry', reason });
      expect(response.status).toBe(400);
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    [{ message: 'Payment method is not enabled for this club.', code: 'P0001' }, 400, 'PAYMENT_METHOD_DISABLED'],
    [{ message: 'The last salary rate cannot be deleted. Change salary settings or deactivate the employee instead.', code: 'P0001' }, 409, 'LAST_RATE'],
    [{ message: 'connection reset', code: '08006' }, 500, 'SERVER_ERROR'],
  ])('returns a stable code instead of database text (%o)', async (rpcError, status, code) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockSupabase({ rpcError });
    const response = await post({ action: 'delete_record', clubId: CLUB, employeeId: EMPLOYEE, recordId: REQUEST, kind: 'rate', reason: 'Wrong date' });
    expect(response.status).toBe(status);
    const payload = await response.json();
    expect(payload.code).toBe(code);
    expect(payload.error).not.toBe(rpcError.message);
  });

  it.each([
    ['bonus', '🎁 Премия'],
    ['fine', '⚠️ Штраф'],
  ])('records a %s and notifies the club group without payment details', async (kind, title) => {
    const { rpc } = mockSupabase();
    const response = await post({ action: 'record_entry', clubId: CLUB, employeeId: EMPLOYEE, requestId: REQUEST, date: '2026-10-01', kind, amount: 50000, comment: 'Late shift', paymentMethod: 'cash', paymentSource: 'bar' });
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('record_salary_entry_with_status', expect.objectContaining({ p_kind: kind, p_amount: 50000, p_payment_method: null, p_payment_source: null }));
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    const { chatId, text } = mocks.sendTelegramMessage.mock.calls[0][0];
    expect(chatId).toBe('-100123');
    expect(text).toContain(title);
    expect(text).toContain(`${title} Izzat: 50 000 UZS`);
    expect(text).toContain('Owner Name: Late shift');
    expect(text).not.toContain('Бар');
    expect(text).not.toContain('Наличные');
    expect((await response.json()).notificationQueued).toBe(true);
  });

  it('returns an owner-only code and skips Telegram when the write fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockSupabase({ rpcError: { message: 'Only a club owner can change payroll terms.', code: '42501' } });
    const response = await post({ action: 'change_term', clubId: CLUB, employeeId: EMPLOYEE, kind: 'kpi', amount: 5 });
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('OWNER_ONLY');
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('keeps the committed change when Telegram fails', async () => {
    mockSupabase();
    mocks.sendTelegramMessage.mockRejectedValue(new Error('telegram down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await post({ action: 'set_active', clubId: CLUB, employeeId: EMPLOYEE, active: false });
    expect(response.status).toBe(200);
    expect(console.error).toHaveBeenCalledWith('[telegram/salary] notification failed', expect.anything());
  });

  it('remembers where an entry and a rate change were announced', async () => {
    const { rpc } = mockSupabase();
    await post({ action: 'record_entry', clubId: CLUB, employeeId: EMPLOYEE, requestId: REQUEST, date: '2026-10-01', kind: 'bonus', amount: 100, comment: '' });
    expect(rpc).toHaveBeenCalledWith('set_salary_record_telegram_message', { p_club_id: CLUB, p_kind: 'entry', p_id: REQUEST, p_chat_id: '-100123', p_message_id: 7 });
    await post({ action: 'change_term', clubId: CLUB, employeeId: EMPLOYEE, kind: 'kpi', amount: 5 });
    expect(rpc).toHaveBeenCalledWith('set_salary_record_telegram_message', { p_club_id: CLUB, p_kind: 'rate', p_id: 'rate-1', p_chat_id: '-100123', p_message_id: 7 });
  });

  it('links nothing when the rate change wrote no rate', async () => {
    // A term change that wrote no new rate (a retry) leaves the newest rate as it was.
    const same = { id: 'rate-0', created_at: 't0' };
    const { rpc } = mockSupabase({ rateVersions: [same, same] });
    await post({ action: 'change_term', clubId: CLUB, employeeId: EMPLOYEE, kind: 'kpi', amount: 5 });
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalledWith('set_salary_record_telegram_message', expect.anything());
  });

  it('links an activation to the rate it wrote', async () => {
    const { rpc } = mockSupabase();
    await post({ action: 'set_active', clubId: CLUB, employeeId: EMPLOYEE, active: true });
    expect(rpc).toHaveBeenCalledWith('set_salary_record_telegram_message', expect.objectContaining({ p_kind: 'rate', p_id: 'rate-1' }));
  });

  it('keeps a deleted record\'s announcement and replies to it, only in the club group', async () => {
    const body = { action: 'delete_record', clubId: CLUB, employeeId: EMPLOYEE, recordId: REQUEST, kind: 'entry', reason: 'Paid twice' };
    mockSupabase({ existingEntry: true, coordinates: { telegram_chat_id: '-100123', telegram_message_id: 42 } });
    expect((await post(body)).status).toBe(200);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledOnce();
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
      chatId: '-100123', replyToMessageId: 42, text: expect.stringContaining('🗑 Удалена премия'),
    }));

    mocks.sendTelegramMessage.mockClear();
    mockSupabase({ existingEntry: true, coordinates: { telegram_chat_id: '-100999', telegram_message_id: 42 } });
    await post(body);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledOnce();
    expect(mocks.sendTelegramMessage.mock.calls[0][0]).not.toHaveProperty('replyToMessageId');

    mocks.sendTelegramMessage.mockClear();
    mockSupabase({ existingEntry: true, coordinates: null });
    await post(body);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledOnce();
    expect(mocks.sendTelegramMessage.mock.calls[0][0]).not.toHaveProperty('replyToMessageId');
  });

  describe('a deleted payment gives its money back to the till', () => {
    const body = { action: 'delete_record', clubId: CLUB, employeeId: EMPLOYEE, recordId: REQUEST, kind: 'entry', reason: 'Paid twice' };
    const tillExpense = { date: '2026-12-03', payment_method: 'cash', payment_source: 'game_club', paid_from_reserve: false, paid_from_collected: false };

    it('collects it into its closed day after the delete, with the same reply', async () => {
      const { rpc } = mockSupabase({ existingEntry: true, entryKind: 'payment', paymentExpense: tillExpense });
      const response = await post(body);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true, notificationQueued: true });
      expect(mocks.recollect).toHaveBeenCalledOnce();
      expect(mocks.recollect).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'u1' }), CLUB, ['2026-12-03']);
      const deleted = rpc.mock.calls.findIndex(([name]) => name === 'delete_salary_record');
      expect(rpc.mock.invocationCallOrder[deleted]).toBeLessThan(mocks.recollect.mock.invocationCallOrder[0]);
    });

    it('re-collects on a retried delete but announces it once (SAL-R49)', async () => {
      mockSupabase({ existingEntry: true, entryKind: 'payment', paymentExpense: tillExpense, deletedAt: '2026-12-12T10:00:00Z' });
      const response = await post(body);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true, notificationQueued: false });
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
      expect(mocks.recollect).toHaveBeenCalledOnce();
      expect(mocks.recollect).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'u1' }), CLUB, ['2026-12-03']);
    });

    it.each([
      ['a bar payment', { existingEntry: true, entryKind: 'payment', paymentExpense: { ...tillExpense, payment_source: 'bar' } }],
      ['a payment from collected money', { existingEntry: true, entryKind: 'payment', paymentExpense: { ...tillExpense, paid_from_collected: true } }],
      ['a payment from the reserve (212)', { existingEntry: true, entryKind: 'payment', paymentExpense: { ...tillExpense, paid_from_reserve: true } }],
      ['a payment without an expense', { existingEntry: true, entryKind: 'payment', paymentExpense: null }],
      ['a bonus', { existingEntry: true, entryKind: 'bonus', paymentExpense: tillExpense }],
    ])('collects nothing for %s', async (_label, options) => {
      mockSupabase(options);
      expect((await post(body)).status).toBe(200);
      expect(mocks.recollect).not.toHaveBeenCalled();
    });

    it('collects nothing for a deleted rate or a refused delete', async () => {
      mockSupabase({ paymentExpense: tillExpense });
      expect((await post({ ...body, kind: 'rate' })).status).toBe(200);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      mockSupabase({ existingEntry: true, entryKind: 'payment', paymentExpense: tillExpense, rpcError: { message: 'denied', code: '42501' } });
      expect((await post(body)).status).toBe(403);
      expect(mocks.recollect).not.toHaveBeenCalled();
    });
  });

  it('sends nothing when the record could not be deleted', async () => {
    mockSupabase({ existingEntry: true, rpcError: { message: 'denied', code: '42501' }, coordinates: { telegram_chat_id: '-100123', telegram_message_id: 42 } });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await post({ action: 'delete_record', clubId: CLUB, employeeId: EMPLOYEE, recordId: REQUEST, kind: 'entry', reason: 'x' })).status).toBe(403);
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  describe('with a staff group', () => {
    const STAFF = '-100777';
    const entry = (kind: string, amount = 50000) => ({ action: 'record_entry', clubId: CLUB, employeeId: EMPLOYEE, requestId: REQUEST, date: '2026-10-01', kind, amount, comment: '' });
    const deletion = { action: 'delete_record', clubId: CLUB, employeeId: EMPLOYEE, recordId: REQUEST, kind: 'entry', reason: 'Paid twice' };
    beforeEach(() => {
      vi.stubEnv('TELEGRAM_MAIN_STAFF_CHAT_ID', STAFF);
      mocks.sendTelegramMessage.mockResolvedValue({ result: { chat: { id: Number(STAFF) }, message_id: 8 } });
    });

    it.each([['bonus', '🎁 Премия'], ['fine', '⚠️ Штраф']])('sends a %s to the staff group with the branch and remembers it there', async (kind, title) => {
      const { rpc, serviceReads } = mockSupabase();
      await post(entry(kind));
      expect(serviceReads).toEqual([
        { table: 'club_showcases', columns: 'translations', filters: [['club_id', CLUB]] },
        { table: 'clubs', columns: 'name', filters: [['id', CLUB]] },
      ]);
      expect(mocks.sendTelegramMessage).toHaveBeenCalledOnce();
      const { chatId, text } = mocks.sendTelegramMessage.mock.calls[0][0];
      expect(chatId).toBe(STAFF);
      expect(text.split('\n')[0]).toBe(`${title} · Амир Темур · Izzat: 50 000 UZS`);
      expect(rpc).toHaveBeenCalledWith('set_salary_record_telegram_message', expect.objectContaining({ p_kind: 'entry', p_chat_id: STAFF, p_message_id: 8 }));
    });

    it('names the club when it has no public branch name', async () => {
      mockSupabase({ showcase: null });
      await post(entry('bonus'));
      expect(mocks.sendTelegramMessage.mock.calls[0][0].text.split('\n')[0]).toBe('🎁 Премия · Pixel Gaming · Izzat: 50 000 UZS');
    });

    it('still sends the notice, without a branch, when the service client is unavailable', async () => {
      mockSupabase();
      mocks.createServiceClient.mockImplementation(() => { throw new Error('Missing Supabase service environment variables'); });
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await post(entry('bonus'));
      expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({ chatId: STAFF }));
      expect(mocks.sendTelegramMessage.mock.calls[0][0].text.split('\n')[0]).toBe('🎁 Премия Izzat: 50 000 UZS');
    });

    it('reads no branch when the payroll write failed', async () => {
      const { serviceReads } = mockSupabase({ rpcError: { message: 'denied', code: '42501' } });
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      expect((await post(entry('bonus'))).status).toBe(403);
      expect(serviceReads).toEqual([]);
      expect(mocks.createServiceClient).not.toHaveBeenCalled();
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('keeps payments and "did not come" days in the club group without a branch', async () => {
      const { serviceReads } = mockSupabase();
      await post({ ...entry('payment'), paymentMethod: 'cash', paymentSource: 'bar' });
      await post(entry('absence', 0));
      expect(mocks.sendTelegramMessage.mock.calls.map(([call]) => call.chatId)).toEqual(['-100123', '-100123']);
      expect(mocks.sendTelegramMessage.mock.calls[0][0].text).not.toContain('Амир Темур');
      expect(serviceReads).toEqual([]);
    });

    it('posts a bonus deletion to the staff group, replying only to an announcement made there', async () => {
      mockSupabase({ existingEntry: true, coordinates: { telegram_chat_id: STAFF, telegram_message_id: 42 } });
      await post(deletion);
      expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
        chatId: STAFF, replyToMessageId: 42, text: expect.stringContaining('🗑 Удалена премия · Амир Темур · Izzat'),
      }));

      mocks.sendTelegramMessage.mockClear();
      // Announced in the club group before the staff group was set up.
      mockSupabase({ existingEntry: true, coordinates: { telegram_chat_id: '-100123', telegram_message_id: 42 } });
      await post(deletion);
      expect(mocks.sendTelegramMessage).toHaveBeenCalledOnce();
      expect(mocks.sendTelegramMessage.mock.calls[0][0]).toMatchObject({ chatId: STAFF });
      expect(mocks.sendTelegramMessage.mock.calls[0][0]).not.toHaveProperty('replyToMessageId');
    });

    it('posts a deleted shortage charge to the staff group, as a reply to its charge notice (215)', async () => {
      mockSupabase({ existingEntry: true, entryKind: 'shortage_charge', coordinates: { telegram_chat_id: STAFF, telegram_message_id: 42 } });
      await post(deletion);
      expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
        chatId: STAFF, replyToMessageId: 42, text: expect.stringContaining('🗑 Удалена недостача на сотрудника · Амир Темур · Izzat'),
      }));
    });

    it('keeps a payment deletion in the club group', async () => {
      mockSupabase({ existingEntry: true, entryKind: 'payment', coordinates: { telegram_chat_id: '-100123', telegram_message_id: 42 } });
      await post(deletion);
      expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
        chatId: '-100123', replyToMessageId: 42, text: expect.stringContaining('🗑 Удалена зарплата Izzat'),
      }));
    });
  });
});
