import { describe, expect, it } from 'vitest';
import type { OnlinePayments, ServicePayments } from '../usecases/onlinePayments';
import { formatRussianDailyFinanceReportCaption } from './dailyFinanceReport';
import { TELEGRAM_CAPTION_MAX_LENGTH } from './messageParts';
import { captionWithOnlinePayments, onlinePaymentsLines } from './onlinePaymentsLines';

const service = (name: string, count: number, total: number, mixedNumbers: number[] = []): ServicePayments => (
  { name, totals: [{ count, total }], firstDate: null, mixedNumbers }
);
const day = (services: ServicePayments[], over: Partial<OnlinePayments> = {}): OnlinePayments => ({ services, unapproved: [], flags: [0], closes: [], ...over });
const lines = (club: OnlinePayments, unlinked: OnlinePayments | null = null) => onlinePaymentsLines({ club, unlinked });

describe('onlinePaymentsLines', () => {
  it('shows the total and each service', () => {
    expect(lines(day([service('Click', 3, 470_000), service('Payme', 4, 146_000), service('Beepul', 1, 50_000)])))
      .toEqual(['📲 Онлайн-оплаты за день: 666 000 UZS (Click 470 000, Payme 146 000, Beepul 50 000)']);
  });

  it('says up to when a day without a close was counted, in the caption too', () => {
    const at = new Date('2026-12-26T01:00:00Z');
    const click = [service('Click', 1, 1_000)];
    expect(lines(day(click, { closes: [{ at, kind: 'open' }] }))).toEqual(['📲 Онлайн-оплаты по 06:00, день не закрыт: 1 000 UZS (Click 1 000)']);
    expect(lines(day(click, { closes: [{ at: new Date('2026-12-26T03:00:00Z'), kind: 'waiting' }] }))).toEqual(['📲 Онлайн-оплаты по 08:00, день не закрыт: 1 000 UZS (Click 1 000)']);
    expect(lines(day(click, { closes: [{ at, kind: 'later' }] }))).toEqual(['📲 Онлайн-оплаты по 06:00, закрыто позже: 1 000 UZS (Click 1 000)']);
    expect(lines(day(click, { closes: [{ at, kind: 'closed' }] }))).toEqual(['📲 Онлайн-оплаты за день: 1 000 UZS (Click 1 000)']);
    // It is no warning of its own.
    expect(captionWithOnlinePayments(['first'], [], { club: day(click, { closes: [{ at, kind: 'open' }] }), unlinked: null }, 200))
      .toBe('first\n📲 Онлайн-оплаты по 06:00, день не закрыт: 1 000 UZS (Click 1 000)');
  });

  it('says a service without payments has no data, never 0', () => {
    expect(lines(day([service('Click', 3, 470_000), service('Payme', 0, 0)])))
      .toEqual(['📲 Онлайн-оплаты за день: 470 000 UZS (Click 470 000, Payme: нет данных)']);
  });

  it('says nothing without rows, or when they could not be read', () => {
    expect(onlinePaymentsLines(undefined)).toEqual([]);
    expect(lines(day([service('Click', 0, 0)]), day([]))).toEqual([]);
  });

  it('keeps new services, unlinked groups, flags and a second number on lines of their own', () => {
    expect(lines(
      day([service('Click', 1, 1_000, [7, 9])], { unapproved: [service('Uzum', 2, 9_000), service('Idle', 0, 0)], flags: [2] }),
      day([], { unapproved: [service('Payme', 3, 100_000), service('Uzum', 1, 46_000)], flags: [1] }),
    )).toEqual([
      '📲 Онлайн-оплаты за день: 1 000 UZS (Click 1 000)',
      '⚠️ Новый сервис «Uzum»: 2 платежа на 9 000 UZS, не учтено',
      '⚠️ Click: в одной группе разные номера сервиса (7, 9), один может быть другого клуба',
      '⚠️ Онлайн-оплаты, группа не привязана к клубу: 4 платежа на 146 000 UZS, не учтено',
      '⚠️ Онлайн-оплаты, сообщений на проверку: 2',
      '⚠️ Онлайн-оплаты, сообщений на проверку в непривязанной группе: 1',
    ]);
  });
});

describe('the caption of the report', () => {
  const troubled = {
    club: day([service('Click', 1, 1_000, [7, 9])], { unapproved: [service('Uzum', 2, 9_000)], flags: [2] }),
    unlinked: day([], { unapproved: [service('Payme', 3, 100_000)], flags: [1] }),
  };
  const FULL = '📲 Онлайн-оплаты за день: 1 000 UZS (Click 1 000)';
  const SHORT = '📲 Онлайн-оплаты за день: 1 000 UZS';
  const WARNING = '⚠️ Онлайн-оплаты: есть что проверить, /payments';
  const caption = (others: string[], payments: Parameters<typeof captionWithOnlinePayments>[2] = troubled) => captionWithOnlinePayments(['first'], others, payments, 200);

  it('has the total in its place and every warning in one short line at the end', () => {
    expect(caption(['last'])).toBe(['first', FULL, 'last', WARNING].join('\n'));
    expect(caption(['last'], { club: day([service('Click', 1, 1_000)]), unlinked: null })).toBe(['first', FULL, 'last'].join('\n'));
    // Payments of an unlinked group only: a warning without a total.
    expect(caption(['last'], { club: day([]), unlinked: troubled.unlinked })).toBe(['first', 'last', WARNING].join('\n'));
    expect(captionWithOnlinePayments(['first'], ['last'], undefined, 200)).toBe('first\nlast');
  });

  it('gives up the warning, then the services, then the total, and never a line it had without them', () => {
    const room = (left: number) => 'x'.repeat(200 - 'first\n'.length - left);
    const lines = (left: number) => caption([room(left)]).split('\n');
    expect(lines(FULL.length + WARNING.length + 2)).toEqual(['first', FULL, expect.any(String), WARNING]);
    expect(lines(FULL.length + WARNING.length + 1)).toEqual(['first', FULL, expect.any(String)]);
    expect(lines(FULL.length)).toEqual(['first', SHORT, expect.any(String)]);
    expect(lines(SHORT.length)).toEqual(['first', expect.any(String)]);
    expect(lines(-50)).toEqual(['first', room(-50)]);
  });

  it('makes room for the line of the review digest below it', () => {
    const DIGEST = '🤖 ИИ-бот: ответов на отзывы Google Maps: 12';
    const withDigest = (left: number) => captionWithOnlinePayments(['first'], ['x'.repeat(200 - 'first\n'.length - DIGEST.length - 1 - left)], troubled, 200, [DIGEST]).split('\n');
    expect(withDigest(FULL.length + WARNING.length + 2)).toEqual(['first', FULL, expect.any(String), WARNING, DIGEST]);
    expect(withDigest(FULL.length + WARNING.length + 1)).toEqual(['first', FULL, expect.any(String), DIGEST]);
    expect(withDigest(SHORT.length)).toEqual(['first', expect.any(String), DIGEST]);
    // Nothing else to say: no empty line above it.
    expect(captionWithOnlinePayments([], [], undefined, 200, [DIGEST])).toBe(DIGEST);
  });

  it('keeps every line of a report near Telegram\'s limit', () => {
    const input = {
      clubName: 'Клуб', businessDateLabel: '27 декабря 2026', gameClubIncome: 0, computerIncome: 0, debtIncome: 0, playstationIncome: 0, barSales: 0,
      barCost: 0, gameClubProfit: 0, barProfit: 0, stockPurchases: 0, gameClubExpenses: 0, barExpenses: 0, gameClubExpenseCategories: [],
      barExpenseCategories: [], monthToDateRevenue: 0, gameClubMoneyLeft: 0, averageDailyGameClubIncome: 0, barMoneyLeft: 0, inventoryValue: 0, activeDebts: 0,
      moneyWhereabouts: { kassa: 10 ** 60, collected: 10 ** 60, reserveSums: 10 ** 60, reserveUsd: 0, totalSums: 10 ** 60 },
      uncollectedDays: Array.from({ length: 12 }, (_, index) => ({ date: `2026-12-${String(index + 1).padStart(2, '0')}`, amount: 1_000_000 })),
      internetPaymentDueDate: '2026-12-30',
    } as unknown as Parameters<typeof formatRussianDailyFinanceReportCaption>[0];
    const plain = formatRussianDailyFinanceReportCaption(input);
    const full = formatRussianDailyFinanceReportCaption({ ...input, onlinePayments: troubled });
    expect(plain.length).toBeGreaterThan(700);
    expect(full.length).toBeLessThanOrEqual(TELEGRAM_CAPTION_MAX_LENGTH);
    for (const line of plain.split('\n')) expect(full.split('\n')).toContain(line);
    expect(full).toContain(SHORT);
  });
});
