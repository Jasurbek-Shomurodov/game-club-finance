import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  sendTelegramMessage: vi.fn(),
  recollect: vi.fn(async () => []),
  paymentDays: vi.fn(async () => undefined),
  afterTasks: [] as Promise<unknown>[],
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/closedDayCollect', () => ({ recollectClosedDaysAndNotify: mocks.recollect }));
vi.mock('@/lib/telegram/paymentDayDelivery', () => ({ sendWaitingPaymentDayMessages: mocks.paymentDays }));
// after() needs a live request scope; run the task immediately and let tests await it.
vi.mock('next/server', () => ({ after: (task: () => unknown) => { mocks.afterTasks.push(Promise.resolve().then(task)); } }));
vi.mock('@/lib/telegram/sendDailyFinanceReport', async (importOriginal) => ({ ...await importOriginal<object>(), sendTelegramMessage: mocks.sendTelegramMessage }));

import { DELETE, PATCH } from './route';

const CLUB = '290c5c33-9dfa-464a-a072-ef5a231f5308';
const ENTRY = '40c05af5-5a59-45ae-a891-19a18228a721';
const entry = { date: '2026-10-24', cash_income: 2_134_000, terminal_income: 0, card_income: 0, playstation_income: 0 };

/** `get_day_close_ledger` with the entry's cash taken by a collection of the 25th, a later day. */
const TAKEN_ON_25TH = {
  lines: { cash: [
    { day: '2026-10-24', net: 2_134_000, collected: 0, collected_own: 0, balance: 2_134_000 },
    { day: '2026-10-25', net: 100_000, collected: 2_234_000, collected_own: 0, balance: 0 },
  ], terminal: [], card: [], playstation: [], bar: [] },
  carried: 0,
  closed: ['2026-10-25'],
  requests: { game_club: [], bar: [] },
};
const INSUFFICIENT = { message: 'Insufficient payment method balance', hint: 'INSUFFICIENT_BALANCE' };
type LedgerReply = { data: unknown; error: { code: string; message: string } | null };

function mockSupabase({ ledger = { data: TAKEN_ON_25TH, error: null } as LedgerReply, found = entry as typeof entry | null, deleted = [{ id: ENTRY }], deleteError = null as { message: string; hint?: string } | null, user = { id: 'u1', email: 'o@example.test', user_metadata: {} } as object | null } = {}) {
  const deleteSpy = vi.fn();
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    let deleting = false;
    builder.select = () => builder;
    builder.eq = () => builder;
    builder.delete = () => { deleting = true; deleteSpy(); return builder; };
    builder.maybeSingle = () => Promise.resolve({ data: table === 'profiles' ? { full_name: 'Alisher' } : found, error: null });
    builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: deleting && !deleteError ? deleted : null, error: deleting ? deleteError : null }).then(resolve);
    return builder;
  });
  const rpc = vi.fn(async () => ledger);
  mocks.createClient.mockResolvedValue({ auth: { getUser: () => Promise.resolve({ data: { user } }) }, from, rpc });
  return { deleteSpy, rpc };
}

async function call(body: unknown) {
  const response = await DELETE(new Request('https://example.test/api/daily-cash', {
    method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  await Promise.all(mocks.afterTasks.splice(0));
  return response;
}

describe('DELETE /api/daily-cash', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'token');
    vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', CLUB);
    vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', '-1001');
    mocks.sendTelegramMessage.mockResolvedValue({});
  });

  it('deletes the entry as the user and tells the club group', async () => {
    const { deleteSpy } = mockSupabase();
    expect((await call({ clubId: CLUB, entryId: ENTRY })).status).toBe(200);
    expect(deleteSpy).toHaveBeenCalledOnce();
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
      chatId: '-1001',
      text: expect.stringMatching(/🗑 Удалена выручка: [\s\S]*Наличные 2 134 000[\s\S]*Удалил\(а\) Alisher/),
    }));
  });

  it('sends nothing when RLS refused the delete or the entry is missing', async () => {
    mockSupabase({ deleted: [] });
    expect((await call({ clubId: CLUB, entryId: ENTRY })).status).toBe(404);
    mockSupabase({ found: null });
    expect((await call({ clubId: CLUB, entryId: ENTRY })).status).toBe(404);
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('tells a closed day from a server fault and sends nothing for either', async () => {
    mockSupabase({ deleteError: { message: 'this day is closed.', hint: 'day_collected' } });
    expect((await call({ clubId: CLUB, entryId: ENTRY })).status).toBe(409);
    mockSupabase({ deleteError: { message: 'The month 2026-10 is closed', hint: 'month_closed' } });
    const inClosedMonth = await call({ clubId: CLUB, entryId: ENTRY });
    expect([inClosedMonth.status, await inClosedMonth.json()]).toEqual([409, { code: 'MONTH_CLOSED' }]);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockSupabase({ deleteError: { message: 'connection lost' } });
    expect((await call({ clubId: CLUB, entryId: ENTRY })).status).toBe(500);
    consoleError.mockRestore();
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('names the collection that already took the money, and says it was spent when none did or the days cannot be read', async () => {
    const { rpc } = mockSupabase({ deleteError: INSUFFICIENT });
    const response = await call({ clubId: CLUB, entryId: ENTRY });
    expect([response.status, await response.json()]).toEqual([409, { code: 'INSUFFICIENT_BALANCE', collectedOn: '2026-10-25' }]);
    expect(rpc).toHaveBeenCalledWith('get_day_close_ledger', { p_club_id: CLUB, p_date: '2026-10-24' });

    const spent = { ...TAKEN_ON_25TH, lines: { ...TAKEN_ON_25TH.lines, cash: [{ day: '2026-10-24', net: 2_134_000, collected: 0, collected_own: 0, balance: 2_134_000 }, { day: '2026-10-25', net: -2_134_000, collected: 0, collected_own: 0, balance: 0 }] } };
    mockSupabase({ deleteError: INSUFFICIENT, ledger: { data: spent, error: null } });
    expect(await (await call({ clubId: CLUB, entryId: ENTRY })).json()).toEqual({ code: 'INSUFFICIENT_BALANCE' });

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockSupabase({ deleteError: INSUFFICIENT, ledger: { data: null, error: { code: 'PGRST202', message: 'no such function' } } });
    const unread = await call({ clubId: CLUB, entryId: ENTRY });
    expect([unread.status, await unread.json()]).toEqual([409, { code: 'INSUFFICIENT_BALANCE' }]);
    expect(consoleError).toHaveBeenCalledOnce();
    consoleError.mockRestore();
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('rejects a signed-out user and a malformed request', async () => {
    mockSupabase({ user: null });
    expect((await call({ clubId: CLUB, entryId: ENTRY })).status).toBe(401);
    const { deleteSpy } = mockSupabase();
    expect((await call({ clubId: CLUB, entryId: 'x' })).status).toBe(400);
    expect(deleteSpy).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/daily-cash', () => {
  const stored = { ...entry, comment: null as string | null };
  const edit = { clubId: CLUB, entryId: ENTRY, date: entry.date, cashIncome: 2_234_000, terminalIncome: 0, cardIncome: 0, playstationIncome: 0, comment: null };

  function mockUpdate({ ledger = { data: TAKEN_ON_25TH, error: null } as LedgerReply, updated = [{ id: ENTRY }], updateError = null as { message: string; code?: string; hint?: string } | null, found = stored as typeof stored | null } = {}) {
    const updateSpy = vi.fn();
    const from = vi.fn((table: string) => {
      const builder: Record<string, unknown> = {};
      let updating = false;
      builder.select = () => builder;
      builder.eq = () => builder;
      builder.update = (values: unknown) => { updating = true; updateSpy(values); return builder; };
      builder.maybeSingle = () => Promise.resolve({
        data: table === 'profiles' ? { full_name: 'Alisher' } : table === 'clubs' ? { business_day_start_hour: 0 } : found,
        error: null,
      });
      builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: updating && !updateError ? updated : null, error: updating ? updateError : null }).then(resolve);
      return builder;
    });
    mocks.createClient.mockResolvedValue({ auth: { getUser: () => Promise.resolve({ data: { user: { id: 'u1', email: 'o@example.test', user_metadata: {} } } }) }, from, rpc: vi.fn(async () => ledger) });
    return { updateSpy };
  }

  async function patch(body: unknown) {
    const response = await PATCH(new Request('https://example.test/api/daily-cash', {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }));
    await Promise.all(mocks.afterTasks.splice(0));
    return response;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'token');
    vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', CLUB);
    vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', '-1001');
    mocks.sendTelegramMessage.mockResolvedValue({});
  });

  it('saves the correction as the user and tells the club group what changed', async () => {
    const { updateSpy } = mockUpdate();
    expect((await patch(edit)).status).toBe(200);
    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ cash_income: 2_234_000, date: entry.date }));
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(expect.objectContaining({
      chatId: '-1001',
      text: expect.stringMatching(/✏️ Изменена выручка: 2 234 000 UZS[\s\S]*Наличные: 2 134 000 → 2 234 000[\s\S]*Изменил\(а\) Alisher/),
    }));
  });

  it('posts nothing when the save changed nothing', async () => {
    mockUpdate();
    expect((await patch({ ...edit, cashIncome: entry.cash_income })).status).toBe(200);
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('sends nothing when RLS refused the edit or the database rejected it', async () => {
    mockUpdate({ updated: [] });
    expect((await patch(edit)).status).toBe(404);
    mockUpdate({ updateError: { message: 'this day is closed.', hint: 'day_collected' } });
    expect(await (await patch(edit)).json()).toEqual({ code: 'DAY_COLLECTED' });
    mockUpdate({ updateError: { message: 'The month 2026-10 is closed', hint: 'month_closed' } });
    expect(await (await patch(edit)).json()).toEqual({ code: 'MONTH_CLOSED' });
    mockUpdate({ updateError: { message: 'duplicate key', code: '23505' } });
    expect(await (await patch(edit)).json()).toEqual({ code: 'DUPLICATE_DATE' });
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('names the collection that already took the income being lowered, QR money too', async () => {
    mockUpdate({ updateError: INSUFFICIENT });
    const response = await patch({ ...edit, cashIncome: 2_000_000 });
    expect([response.status, await response.json()]).toEqual([409, { code: 'INSUFFICIENT_BALANCE', collectedOn: '2026-10-25' }]);

    // QR money is in Terminal; a QR amount the form did not send stays as it was.
    const terminal = { ...TAKEN_ON_25TH, lines: { ...TAKEN_ON_25TH.lines, cash: [], terminal: TAKEN_ON_25TH.lines.cash } };
    const lowered = async (change: object) => {
      mockUpdate({ updateError: INSUFFICIENT, found: { ...stored, qr_income: 500_000, qr_kind: 'manual' } as never, ledger: { data: terminal, error: null } });
      return (await patch({ ...edit, cashIncome: entry.cash_income, ...change })).json();
    };
    expect(await lowered({ qrIncome: 400_000 })).toEqual({ code: 'INSUFFICIENT_BALANCE', collectedOn: '2026-10-25' });
    expect(await lowered({})).toEqual({ code: 'INSUFFICIENT_BALANCE' });
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    expect(mocks.recollect).not.toHaveBeenCalled();
  });

  it('rejects malformed amounts, dates and future days before writing', async () => {
    const { updateSpy } = mockUpdate();
    expect((await patch({ ...edit, cashIncome: -1 })).status).toBe(400);
    expect((await patch({ ...edit, date: '24.10.2026' })).status).toBe(400);
    expect((await patch({ ...edit, date: '2999-01-01' })).status).toBe(400);
    expect((await patch({ ...edit, comment: 'x'.repeat(301) })).status).toBe(400);
    expect(updateSpy).not.toHaveBeenCalled();
    expect(mocks.recollect).not.toHaveBeenCalled();
  });

  it('saves an entry whose four incomes are all zero: it closes a day with no Game Club income (TG-R56)', async () => {
    const { updateSpy } = mockUpdate();
    const response = await patch({ ...edit, cashIncome: 0, terminalIncome: 0, cardIncome: 0, playstationIncome: 0, comment: 'nothing today' });
    expect(response.status).toBe(200);
    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({
      cash_income: 0, terminal_income: 0, card_income: 0, playstation_income: 0,
    }));
    // A comment of exactly 300 characters still saves.
    expect((await patch({ ...edit, comment: 'x'.repeat(300) })).status).toBe(200);
  });

  describe('the count of the online payments the Terminal amount came from (239)', () => {
    const COUNT = '5b1f0f2e-0c4e-4b57-9a53-7f2f3c9a1b10';

    it('is written only when the form names one, so other saves work without the column', async () => {
      const { updateSpy } = mockUpdate();
      expect((await patch({ ...edit, paymentCountId: COUNT })).status).toBe(200);
      expect(updateSpy).toHaveBeenLastCalledWith(expect.objectContaining({ payment_count_id: COUNT }));
      expect((await patch(edit)).status).toBe(200);
      expect(updateSpy.mock.lastCall?.[0]).not.toHaveProperty('payment_count_id');
      expect((await patch({ ...edit, paymentCountId: 'x' })).status).toBe(400);
      expect((await patch({ ...edit, paymentCountId: null })).status).toBe(400);
      expect(updateSpy).toHaveBeenCalledTimes(2);
    });

    it('has its own error when the database refuses it', async () => {
      mockUpdate({ updateError: { message: 'This count cannot be used.', code: '22023', hint: 'payment_count_invalid' } });
      const response = await patch({ ...edit, paymentCountId: COUNT });
      expect([response.status, await response.json()]).toEqual([409, { code: 'PAYMENT_COUNT_INVALID' }]);
      expect(mocks.paymentDays).not.toHaveBeenCalled();
    });

    it('asks for the group\'s message only when Terminal, the date or the count is new', async () => {
      mockUpdate();
      await patch(edit);
      expect(mocks.paymentDays).not.toHaveBeenCalled();
      await patch({ ...edit, terminalIncome: 5 });
      await patch({ ...edit, date: '2026-10-20' });
      await patch({ ...edit, paymentCountId: COUNT });
      expect(mocks.paymentDays.mock.calls).toEqual(Array(3).fill([CLUB, expect.any(Number)]));
    });
  });

  describe('the QR amount (243)', () => {
    const typed = { ...stored, qr_income: 500_000, qr_kind: 'manual' };
    const notice = () => mocks.sendTelegramMessage.mock.lastCall?.[0].text as string | undefined;

    it('is written only when the form typed one, as a whole amount', async () => {
      const { updateSpy } = mockUpdate({ found: typed, updated: [{ id: ENTRY, qr_income: 0, qr_kind: 'manual' }] as never });
      expect((await patch({ ...edit, cashIncome: entry.cash_income, qrIncome: 0 })).status).toBe(200);
      expect(updateSpy).toHaveBeenLastCalledWith(expect.objectContaining({ qr_income: 0 }));
      expect(notice()).toContain('QR: 500 000 → 0');
      expect((await patch(edit)).status).toBe(200);
      expect(updateSpy.mock.lastCall?.[0]).not.toHaveProperty('qr_income');
      for (const qrIncome of [-1, '5', null, Number.NaN]) expect((await patch({ ...edit, qrIncome })).status).toBe(400);
      expect(updateSpy).toHaveBeenCalledTimes(2);
    });

    it('has its own error when the database refuses it, and nothing is told', async () => {
      for (const hint of ['qr_income_automatic', 'qr_income_required', 'qr_income_off']) {
        mockUpdate({ updateError: { message: 'refused', code: '42501', hint } });
        const response = await patch({ ...edit, qrIncome: 5 });
        expect([response.status, await response.json()], hint).toEqual([409, { code: 'QR_INCOME_REFUSED' }]);
      }
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
      expect(mocks.paymentDays).not.toHaveBeenCalled();
    });

    it('that this very save counted is told, and its money can cover an earlier closed day', async () => {
      mockUpdate({ found: { ...stored, qr_income: null, qr_kind: 'auto' } as never, updated: [{ id: ENTRY, qr_income: 616_000, qr_kind: 'auto' }] as never });
      expect((await patch({ ...edit, cashIncome: entry.cash_income })).status).toBe(200);
      expect(notice()?.replaceAll(/\s/g, ' ')).toContain('Изменена выручка: 2 750 000 UZS');
      expect(notice()?.replaceAll(/\s/g, ' ')).toContain('QR: не посчитано → 616 000');
      expect(mocks.recollect).toHaveBeenCalledOnce();
      expect(mocks.paymentDays).toHaveBeenCalledOnce();
    });
  });

  describe('Terminal from the approved reports (265)', () => {
    const reported = { ...stored, terminal_income: 900_000, terminal_kind: 'report' };
    const answer = (terminal_income: number, terminal_kind: string | null) => [{ id: ENTRY, terminal_income, terminal_kind }] as never;
    const { terminalIncome: typed, ...withoutTerminal } = edit;
    const notice = () => (mocks.sendTelegramMessage.mock.lastCall?.[0].text as string | undefined)?.replaceAll(/\s/g, ' ');

    it('is not among what a correction writes, and stays as the database has it', async () => {
      const { updateSpy } = mockUpdate({ found: reported as never, updated: answer(900_000, 'report') });
      expect((await patch(withoutTerminal)).status).toBe(200);
      expect(updateSpy.mock.lastCall?.[0]).not.toHaveProperty('terminal_income');
      expect(updateSpy.mock.lastCall?.[0]).not.toHaveProperty('terminal_kind');
      expect(notice()).toContain('Изменена выручка: 3 134 000 UZS');
      expect(notice()).not.toContain('Терминал:');
      // Nothing changed at all: nobody is told.
      mocks.sendTelegramMessage.mockClear();
      expect((await patch({ ...withoutTerminal, cashIncome: entry.cash_income })).status).toBe(200);
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
      expect(mocks.paymentDays).not.toHaveBeenCalled();
    });

    it('without an approved report is said in the notice beside its 0', async () => {
      mockUpdate({ found: { ...reported, terminal_income: 0, terminal_kind: 'missing' } as never, updated: answer(0, 'missing') });
      expect((await patch(withoutTerminal)).status).toBe(200);
      expect(notice()).toContain('Терминал: 0, нет отчёта');
    });

    it('has to be there on a typed day, as before, and is written as before', async () => {
      const { updateSpy } = mockUpdate();
      expect((await patch(withoutTerminal)).status).toBe(400);
      expect(updateSpy).not.toHaveBeenCalled();
      expect((await patch({ ...edit, terminalIncome: typed })).status).toBe(200);
      expect(updateSpy).toHaveBeenCalledWith({
        date: entry.date, cash_income: 2_234_000, terminal_income: 0, card_income: 0, playstation_income: 0, comment: null, updated_at: expect.any(String),
      });
    });

    it('has its own error when the database refuses it, and one to try again when the day is held', async () => {
      const refused = async (updateError: { message: string; code?: string; hint?: string }, found: object = reported) => {
        mockUpdate({ updateError, found: found as never });
        const response = await patch({ ...edit, terminalIncome: 5 });
        return [response.status, (await response.json() as { code: string }).code];
      };
      for (const hint of ['terminal_from_reports', 'terminal_kind_set_by_app', 'terminal_reports_off']) {
        expect(await refused({ message: 'refused', code: '42501', hint }), hint).toEqual([409, 'TERMINAL_REFUSED']);
      }
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      for (const code of ['55P03', '40P01']) {
        expect(await refused({ message: 'lock', code }), code).toEqual([409, 'BUSY']);
        expect(await refused({ message: 'lock', code }, stored), code).toEqual([500, 'SERVER_ERROR']);
      }
      consoleError.mockRestore();
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });
  });

  it('answers that the QR payments are still not counted, so the page calls that no success, and tells the group nothing', async () => {
    const before = { ...stored, qr_income: null, qr_kind: 'auto' };
    const again = async (qrIncome: number | null) => {
      mockUpdate({ found: before as never, updated: [{ id: ENTRY, qr_income: qrIncome, qr_kind: 'auto' }] as never });
      return (await patch({ ...edit, cashIncome: entry.cash_income })).json();
    };
    expect(await again(null)).toEqual({ updated: true, qrUncounted: true });
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    expect(await again(0)).toEqual({ updated: true });
  });

  describe('money freed for an earlier closed day', () => {
    it('collects it after raised income, with the same reply', async () => {
      const { updateSpy } = mockUpdate();
      const response = await patch(edit);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ updated: true });
      expect(mocks.recollect).toHaveBeenCalledOnce();
      expect(mocks.recollect).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'u1' }), CLUB, [entry.date, entry.date]);
      expect(updateSpy.mock.invocationCallOrder[0]).toBeLessThan(mocks.recollect.mock.invocationCallOrder[0]);
    });

    it('collects for the old and new day when the income moves, even when it goes down', async () => {
      mockUpdate();
      expect((await patch({ ...edit, date: '2026-10-20', cashIncome: 1_000_000 })).status).toBe(200);
      expect(mocks.recollect).toHaveBeenCalledWith(expect.anything(), expect.anything(), CLUB, [entry.date, '2026-10-20']);
    });

    it('collects nothing when the income only goes down or stays, or the edit is refused', async () => {
      mockUpdate();
      expect((await patch({ ...edit, cashIncome: 2_000_000 })).status).toBe(200);
      expect((await patch({ ...edit, cashIncome: entry.cash_income, comment: 'note' })).status).toBe(200);
      mockUpdate({ updated: [] });
      expect((await patch(edit)).status).toBe(404);
      mockUpdate({ updateError: { message: 'this day is closed.', hint: 'day_collected' } });
      expect((await patch(edit)).status).toBe(409);
      expect(mocks.recollect).not.toHaveBeenCalled();
    });
  });
});
