import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.hoisted(() => vi.fn());
vi.mock('./sendDailyFinanceReport', () => ({ sendTelegramMessage: send }));

import {
  buildDayCollectedNotice,
  buildDayUncollectedNotice,
  buildExchangeDeletedNotice,
  buildExpenseChangedNotice,
  buildExpenseDeletedNotice,
  buildIncomeChangedNotice,
  buildIncomeDeletedNotice,
  sendClubNotice,
} from './entryChangeNotification';

const expense = {
  amount: 5_500_000, category: 'electricity', comment: 'Mehrinoz', date: '2026-10-24', payment_method: 'cash', payment_source: 'game_club',
};

/** The money of a day on which nothing happened. */
const empty = {
  received: 0, gameClubExpenses: 0, debtsWritten: 0, total: 0, methods: [],
  barSales: 0, barPurchases: 0, barExpenses: 0, barLeft: 0, debtPaymentsTotal: 0, debtPayments: [],
};

describe('entry change notices', () => {
  it('describes a deleted expense with its date, comment and who deleted it', () => {
    expect(buildExpenseDeletedNotice({ ...expense, payment_source: 'bar' }, 'Owner').split('\n')).toEqual([
      '🗑 Удалён расход: 5 500 000 UZS',
      'Бар · Электричество · Наличные · 24 октября',
      '💬 Mehrinoz',
      'Удалил(а) Owner',
    ]);
  });

  it('shows the current expense and old → new only for what changed', () => {
    expect(buildExpenseChangedNotice(expense, { ...expense, payment_method: 'terminal', amount: 6_000_000 }, 'Owner').split('\n')).toEqual([
      '✏️ Изменён расход: 6 000 000 UZS',
      'Игровой клуб · Электричество · Терминал · 24 октября',
      'Сумма: 5 500 000 UZS → 6 000 000 UZS',
      'Оплата: Наличные → Терминал',
      '💬 Mehrinoz',
      'Изменил(а) Owner',
    ]);
    const dateOnly = buildExpenseChangedNotice(expense, { ...expense, date: '2026-10-20' }, 'Owner');
    expect(dateOnly).toContain('Дата: 24 октября → 20 октября');
    expect(dateOnly).not.toContain('Оплата:');
    expect(dateOnly).not.toContain('Категория:');
    const categoryOnly = buildExpenseChangedNotice(expense, { ...expense, category: 'cleaning' }, 'Owner');
    expect(categoryOnly).toContain('Категория: Электричество → Уборка');
  });

  it('shows a changed comment as old → new', () => {
    const text = buildExpenseChangedNotice(expense, { ...expense, comment: null }, 'Owner');
    expect(text).toContain('Комментарий: Mehrinoz → —');
    expect(text).not.toContain('💬');
  });

  it('says a deleted reserve purchase gave its money back to the reserve', () => {
    const text = buildExpenseDeletedNotice({ ...expense, paid_from_reserve: true, payment_method: 'cash' }, 'Owner');
    expect(text.split('\n')[0]).toMatch(/^🗑 Удалён расход из резерва, деньги вернулись в резерв: /);
    expect(text).toContain('Резерв · ');
    expect(text).toContain(' · Сумы · ');
  });

  it('names a USD-account expense by its dollars and account, never a rate or its sums', () => {
    const usd = { ...expense, amount: 1_082_003, category: 'equipment', payment_method: 'usd', usd_amount: '90', usd_rate: '12022.26' };
    expect(buildExpenseDeletedNotice(usd, 'Owner').split('\n')).toEqual([
      '🗑 Удалён расход из резерва, деньги вернулись в резерв: $90',
      'Долларовый счёт · Оборудование · 24 октября',
      '💬 Mehrinoz',
      'Удалил(а) Owner',
    ]);
    const changed = buildExpenseChangedNotice(usd, { ...usd, date: '2026-10-20' }, 'Owner');
    expect(changed.split('\n')).toEqual([
      '✏️ Изменён расход из резерва: $90',
      'Долларовый счёт · Оборудование · 20 октября',
      'Дата: 24 октября → 20 октября',
      '💬 Mehrinoz',
      'Изменил(а) Owner',
    ]);
    expect(changed).not.toContain('по курсу');
    expect(changed).not.toContain('сум');
  });

  it('lists only the non-zero income methods with their total', () => {
    expect(buildIncomeDeletedNotice({
      date: '2026-10-24', cash_income: 2_134_000, terminal_income: 0, card_income: null, playstation_income: 150_000,
    }, 'Owner').split('\n')).toEqual([
      '🗑 Удалена выручка: 2 284 000 UZS',
      'Наличные 2 134 000 · PlayStation 150 000 · 24 октября',
      'Удалил(а) Owner',
    ]);
  });

  it('shows a corrected income entry and old → new only for what changed', () => {
    const before = { date: '2026-10-24', cash_income: 2_000_000, terminal_income: 500_000, card_income: 0, playstation_income: 0, comment: null };
    expect(buildIncomeChangedNotice(before, { ...before, cash_income: 2_100_000, comment: 'kassa' }, 'Admin').split('\n')).toEqual([
      '✏️ Изменена выручка: 2 600 000 UZS',
      'Наличные 2 100 000 · Терминал 500 000 · 24 октября',
      'Наличные: 2 000 000 → 2 100 000',
      'Комментарий: — → kassa',
      'Изменил(а) Admin',
    ]);
    expect(buildIncomeChangedNotice(before, { ...before, date: '2026-10-23' }, 'Owner').split('\n')).toEqual([
      '✏️ Изменена выручка: 2 500 000 UZS',
      'Наличные 2 000 000 · Терминал 500 000 · 23 октября',
      'Дата: 24 октября → 23 октября',
      'Изменил(а) Owner',
    ]);
  });

  it('counts the QR amount in the total, and one not counted yet is not 0 (243)', () => {
    const entry = { date: '2026-12-27', cash_income: 100_000, terminal_income: 50_000, card_income: 0, playstation_income: 0, qr_income: 616_000, qr_kind: 'auto' as const };
    expect(buildIncomeDeletedNotice(entry, 'Owner').split('\n').slice(0, 2)).toEqual(['🗑 Удалена выручка: 766 000 UZS', 'Наличные 100 000 · Терминал 50 000 · QR 616 000 · 27 декабря']);
    // The deleted total was without them, and says so; a day without the field says nothing.
    expect(buildIncomeDeletedNotice({ ...entry, qr_income: null }, 'Owner').split('\n').slice(0, 2)).toEqual(['🗑 Удалена выручка: 150 000 UZS', 'Наличные 100 000 · Терминал 50 000 · QR не посчитано · 27 декабря']);
    expect(buildIncomeDeletedNotice({ ...entry, qr_income: null, qr_kind: null }, 'Owner')).not.toContain('QR');
    const changed = (before: number | null, after: number | null) => buildIncomeChangedNotice({ ...entry, qr_income: before }, { ...entry, qr_income: after }, 'Admin').split('\n').filter((line) => line.startsWith('QR:'));
    expect([changed(null, 616_000), changed(null, 0), changed(500, 0), changed(5, 5), changed(null, null)]).toEqual([
      ['QR: не посчитано → 616 000'], ['QR: не посчитано → 0'], ['QR: 500 → 0'], [], [],
    ]);
    // An entry from before the field says nothing of it.
    expect(buildIncomeChangedNotice({ ...entry, qr_income: null, qr_kind: null }, { ...entry, qr_income: null, qr_kind: null, cash_income: 1 }, 'Admin')).not.toContain('QR');
  });

  it('says that Terminal has no report, never that it is 0 (265)', () => {
    const entry = { date: '2026-12-27', cash_income: 100_000, terminal_income: 0, card_income: 0, playstation_income: 0, terminal_kind: 'missing' as const };
    const report = { ...entry, terminal_income: 900_000, terminal_kind: 'report' as const };
    expect(buildIncomeDeletedNotice(entry, 'Owner').split('\n')[1]).toBe('Наличные 100 000 · Терминал: 0, нет отчёта · 27 декабря');
    const changed = (before: typeof entry | typeof report, after: typeof entry | typeof report) => buildIncomeChangedNotice(before, after, 'Admin').split('\n').filter((line) => line.startsWith('Терминал:'));
    expect(changed(entry, report)).toEqual(['Терминал: 0 (нет отчёта) → 900 000']);
    expect(changed(report, entry)).toEqual(['Терминал: 900 000 → 0 (нет отчёта)']);
    expect(changed(entry, { ...report, terminal_income: 0 })).toEqual(['Терминал: 0 (нет отчёта) → 0']);
    expect(changed(entry, { ...entry, cash_income: 5 })).toEqual([]);
    // A typed 0 stays unsaid, and a typed change reads as before.
    const typed = { ...entry, terminal_kind: null };
    expect(buildIncomeDeletedNotice(typed, 'Owner')).not.toContain('Терминал');
    expect(buildIncomeChangedNotice(typed, { ...typed, terminal_income: 5 }, 'Admin')).toContain('Терминал: 0 → 5');
  });

  it('gives QR its own line beside Terminal when the day is collected', () => {
    const money = {
      received: 700_000, gameClubExpenses: 0, debtsWritten: 0, total: 700_000, methods: [{ method: 'terminal' as const, amount: 700_000 }],
      barSales: 0, barPurchases: 0, barExpenses: 0, barLeft: 0, debtPaymentsTotal: 0, debtPayments: [],
    };
    const split = { ...money, methods: [{ method: 'terminal' as const, amount: 84_000 }, { method: 'qr' as const, amount: 616_000 }] };
    expect(buildDayCollectedNotice('2026-12-27', 'Owner', split, { terminal: 700_000 }).split('\n').slice(1)).toEqual(['🏧 Терминал: 84 000 UZS', '📱 QR-код: 616 000 UZS', '💼 Собрано: 700 000 UZS']);
    expect(buildDayCollectedNotice('2026-12-27', 'Owner', money)).toContain('🏧 Терминал: 700 000 UZS');
  });

  it('describes a deleted exchange in both currencies', () => {
    expect(buildExchangeDeletedNotice({
      date: '2026-10-24', from_method: 'cash', to_method: 'usd', from_amount: '1280000', to_amount: '100', comment: 'сейф',
    }, 'Owner').split('\n')).toEqual([
      '🗑 Удалён обмен: 1 280 000 UZS → $100',
      'Наличные → Доллары · доллары вышли из резерва · 24 октября',
      '💬 сейф',
      'Удалил(а) Owner',
    ]);
  });

  it('says last that a day was closed without a terminal report, and that a photo can still be approved', () => {
    const MISSING = '⚠️ Терминал: 0, нет отчёта. Фото можно подтвердить и после закрытия: /terminal 27.12.2026';
    const notice = (money: Parameters<typeof buildDayCollectedNotice>[2], missing?: boolean) => buildDayCollectedNotice('2026-12-27', 'Owner', money, { cash: 5_000 }, missing).split('\n');
    const read = { ...empty, methods: [{ method: 'cash' as const, amount: 5_000 }] };
    expect(notice(read, true)).toEqual(['✅ День собран: 27 декабря · Owner', '💵 Наличные: 5 000 UZS', '💼 Собрано: 5 000 UZS', MISSING]);
    expect(notice(null, true)).toEqual(['✅ День собран: 27 декабря · Owner', '💼 Собрано: 5 000 UZS (Наличные 5 000)', MISSING]);
    for (const money of [read, null]) expect(notice(money)).toEqual(notice(money, true).slice(0, -1));
  });

  it('announces a collected or reopened day on one line', () => {
    expect(buildDayCollectedNotice('2026-11-14', 'Owner')).toBe('✅ День собран: 14 ноября · Owner');
    // Short: each method as Reports shows it (left after the till paid expenses), the bar's money, then the total collected (REP-R90).
    expect(buildDayCollectedNotice('2026-12-18', 'Owner', {
      ...empty,
      received: 4_331_000,
      gameClubExpenses: 80_000,
      debtsWritten: 40_000,
      total: 4_251_000,
      methods: [{ method: 'cash', amount: 1_234_000 }, { method: 'terminal', amount: 2_867_000 }, { method: 'card', amount: 0 }, { method: 'playstation', amount: 80_000 }],
      barSales: 525_000,
      barPurchases: 100_000,
      barLeft: 425_000,
      debtPaymentsTotal: 70_000,
      debtPayments: [{ method: 'cash', amount: 50_000 }, { method: 'terminal', amount: 20_000 }],
    }, { cash: 1_234_000, terminal: 2_867_000, playstation: 80_000 }).replace(/\s/g, ' ')).toBe([
      '✅ День собран: 18 декабря · Owner',
      '💵 Наличные: 1 234 000 UZS',
      '🏧 Терминал: 2 867 000 UZS',
      '🕹 PlayStation: 80 000 UZS',
      '🍺 Бар: 425 000 UZS',
      '💼 Собрано: 4 181 000 UZS',
    ].join(' '));
    expect(buildDayCollectedNotice('2026-11-14', 'Owner', null, { cash: 10_000 }).replace(/\s/g, ' '))
      .toBe('✅ День собран: 14 ноября · Owner 💼 Собрано: 10 000 UZS (Наличные 10 000)');
    // The bar cash the close collected (earlier days' too) is a line of its own, not the day's "Бар" and not in the total.
    const withBar = (bar: number) => buildDayCollectedNotice('2026-12-18', 'Owner', {
      ...empty, methods: [{ method: 'cash', amount: 1_234_000 }], barLeft: 425_000,
    }, { cash: 1_234_000, bar }).replace(/\s/g, ' ');
    expect(withBar(12_600_000)).toBe([
      '✅ День собран: 18 декабря · Owner', '💵 Наличные: 1 234 000 UZS', '🍺 Бар: 425 000 UZS',
      '💼 Собрано: 1 234 000 UZS', '💼 Собрано из бара: 12 600 000 UZS',
    ].join(' '));
    expect(withBar(0)).not.toContain('Собрано из бара');
    // A 0 line never goes: no bar, card 0.
    expect(buildDayCollectedNotice('2026-11-14', 'Owner', {
      ...empty,
      received: 1_000_000,
      total: 1_000_000,
      methods: [{ method: 'cash', amount: 1_000_000 }, { method: 'card', amount: 0 }],
    }).replace(/\s/g, ' ')).toBe(['✅ День собран: 14 ноября · Owner', '💵 Наличные: 1 000 000 UZS'].join(' '));
    expect(buildDayUncollectedNotice('2026-11-14', 'Owner')).toBe('↩️ День снова открыт: 14 ноября · Owner');
  });
});

describe('sendClubNotice', () => {
  const CLUB = 'club-main';
  beforeEach(() => {
    send.mockReset();
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'bot-token');
    vi.stubEnv('TELEGRAM_MAIN_CLUB_ID', CLUB);
    vi.stubEnv('TELEGRAM_MAIN_CHAT_ID', '-1001');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('posts to the club group only', async () => {
    send.mockResolvedValue({});
    await expect(sendClubNotice(CLUB, 'text', {})).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith({ botToken: 'bot-token', chatId: '-1001', text: 'text' });
    await expect(sendClubNotice('another-club', 'text', {})).resolves.toBe(false);
    expect(send).toHaveBeenCalledOnce();
  });

  it('replies to the given message when one is passed', async () => {
    send.mockResolvedValue({});
    await expect(sendClubNotice(CLUB, 'text', {}, 42)).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith({ botToken: 'bot-token', chatId: '-1001', text: 'text', replyToMessageId: 42 });
    await sendClubNotice(CLUB, 'text', {}, null);
    expect(send).toHaveBeenLastCalledWith({ botToken: 'bot-token', chatId: '-1001', text: 'text' });
  });

  it('never throws when Telegram fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    send.mockRejectedValue(new Error('down'));
    await expect(sendClubNotice(CLUB, 'text', { entryId: 'e1' })).resolves.toBe(false);
  });
});
