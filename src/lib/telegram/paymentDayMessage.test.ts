import { describe, expect, it } from 'vitest';
import type { DayTerminal } from '../repositories/dailyCash';
import type { PaymentDayMessageRow, ServiceTotals } from '../repositories/paymentDays';
import { addedPayments, decidePaymentDayMessage, sameTotals, type DayTotals } from './paymentDayMessage';

const DAY = '2026-12-25';
const FROM = '2026-12-25T01:00:00.000Z';
const UNTIL = '2026-12-25T18:40:00.000Z';
const totals = (click: number, clickCount = 3): ServiceTotals[] => [
  { name: 'Click', count: clickCount, total: click }, { name: 'Payme', count: 4, total: 146_000 }, { name: 'Beepul', count: 0, total: 0 },
];
const FIRST = totals(470_000);
const MORE = totals(500_000, 4);
const NOTHING = [{ name: 'Click', count: 0, total: 0 }];
const live = (services: ServiceTotals[], until = UNTIL): DayTotals => ({ services, range: { start: new Date(FROM), end: new Date(until) } });
type Event = Partial<PaymentDayMessageRow> & Pick<PaymentDayMessageRow, 'kind'> & { live?: DayTotals; result?: 'sent' | 'failed'; saved?: DayTerminal };

const count = (services = FIRST): Event => ({ kind: 'count', services, counted_from: FROM, counted_until: UNTIL });
const save = (terminal: number, services: ServiceTotals[] | null = null, now = live(FIRST)): Event => (
  { kind: 'save', terminal, services, counted_from: services && FROM, counted_until: services && UNTIL, live: now }
);
const edit = (terminal: number, over: Partial<Event> = {}): Event => ({ kind: 'edit', terminal, live: live(FIRST), ...over });
const late = (services: ServiceTotals[], until = '2026-12-26T01:00:00.000Z'): Event => ({ kind: 'late', live: live(services, until) });

/** What the group gets for each thing that happens to one day, in order; null for silence. */
function told(...events: Event[]): Array<string | null> {
  const history: PaymentDayMessageRow[] = [];
  return events.map(({ live: now, result = 'sent', saved, ...event }, index) => {
    const row: PaymentDayMessageRow = {
      id: index, club_id: 'club', date: DAY, services: null, counted_from: null, counted_until: null, terminal: null, created_at: UNTIL, settled_at: null, outcome: null, baseline: false, ...event,
    };
    const { text, services, baseline } = decidePaymentDayMessage(row, history, row.services ? null : now ?? null, saved);
    history.push({ ...row, services, baseline: baseline && result === 'sent', settled_at: UNTIL, outcome: text === null ? 'silent' : result });
    return text;
  });
}

const FULL = [
  '💳 Онлайн-оплаты за 25 декабря',
  '🔵 Click: 470 000 UZS (3 платежа)',
  '🟢 Payme: 146 000 UZS (4 платежа)',
  '🟣 Beepul: нет данных',
  '💰 Всего: 616 000 UZS (7 платежей)',
  '🕓 С 06:00 до 23:40',
].join('\n');
const FULL_MORE = FULL.replace('470 000 UZS (3 платежа)', '500 000 UZS (4 платежа)').replace('616 000 UZS (7 платежей)', '646 000 UZS (8 платежей)');
const TERMINAL = '🏧 Терминал в кассе: 650 000 UZS\n⚖️ Терминал − онлайн: +34 000 UZS';
const MARK = '🔄 Обновление\n';
const DATE = '📅 25 декабря\n';

describe('what the group is told about a day\'s online payments', () => {
  it('a first count: the full message; again with the same totals: nothing; with others: marked', () => {
    expect(told(count(), count(), count(MORE), count(MORE))).toEqual([FULL, null, MARK + FULL_MORE, null]);
    // A source linked meanwhile, without payments, is nothing new.
    expect(told(count(), count([...FIRST, { name: 'Uzum', count: 0, total: 0 }]))[1]).toBeNull();
  });

  it('a save with the count: nothing when Terminal is the total, else the difference', () => {
    expect(told(count(), save(616_000, FIRST))).toEqual([FULL, null]);
    expect(told(count(), save(650_000, FIRST))).toEqual([FULL, DATE + TERMINAL]);
    expect(told(count(), save(600_000, FIRST))[1]).toBe(`${DATE}🏧 Терминал в кассе: 600 000 UZS\n⚖️ Терминал − онлайн: −16 000 UZS`);
    // The field takes whole UZS.
    const fraction = [{ name: 'Click', count: 1, total: 1000.4 }];
    expect(told(count(fraction), save(1000, fraction))[1]).toBeNull();
  });

  it('a save without a count: the full message with Terminal and the difference, or nothing without payments', () => {
    expect(told(save(650_000))).toEqual([`${FULL}\n${TERMINAL}`]);
    expect(told(save(616_000))).toEqual([`${FULL}\n🏧 Терминал в кассе: 616 000 UZS\n⚖️ Терминал − онлайн: 0 UZS`]);
    expect(told(save(650_000, null, live(NOTHING)))).toEqual([null]);
    // After an abandoned tap the day was told before.
    expect(told(count(), save(650_000, null, live(MORE)))[1]).toBe(`${MARK}${FULL_MORE}\n${TERMINAL.replace('+34', '+4')}`);
  });

  it('a later edit: the short message, marked, against what the group was told', () => {
    // Payments that came since are the late update's, not the edit's.
    expect(told(count(), save(616_000, FIRST), edit(650_000, { live: live(MORE) }))).toEqual([FULL, null, MARK + DATE + TERMINAL]);
    expect(told(save(650_000), edit(616_000), edit(616_000), edit(650_000))).toEqual([
      `${FULL}\n${TERMINAL}`, `${MARK}${DATE}🏧 Терминал в кассе: 616 000 UZS\n⚖️ Терминал − онлайн: 0 UZS`, null, MARK + DATE + TERMINAL,
    ]);
    // The entry was moved to a day the group knows nothing of, or one without payments.
    expect(told(edit(650_000))).toEqual([MARK + DATE + TERMINAL]);
    expect(told(edit(650_000, { live: live(NOTHING) }))).toEqual([null]);
  });

  it('an edit with a new count: the count tells the totals, the edit only another Terminal', () => {
    const recount = (terminal: number) => [count(MORE), edit(terminal, { services: MORE, counted_from: FROM, counted_until: UNTIL })];
    expect(told(count(), save(616_000, FIRST), ...recount(646_000))).toEqual([FULL, null, MARK + FULL_MORE, null]);
    // The group had a difference: now there is none.
    expect(told(count(), save(650_000, FIRST), ...recount(646_000))[3]).toBe(`${MARK}${DATE}🏧 Терминал в кассе: 646 000 UZS\n⚖️ Терминал − онлайн: 0 UZS`);
    expect(told(count(), save(616_000, FIRST), ...recount(650_000))[3]).toBe(`${MARK}${DATE}${TERMINAL.replace('+34', '+4')}`);
  });

  it('payments that came later: one marked message with what was added; fewer: nothing, and compared with from then on', () => {
    const [, , update, same] = told(count(), save(616_000, FIRST), late(MORE), late(MORE));
    expect(update).toBe(`${MARK}${FULL_MORE.replace('до 23:40', 'до 06:00, 26 декабря')}\n➕ Click: 30 000 UZS (1 платёж)`);
    expect(same).toBeNull();
    expect(told(save(650_000, null, live(MORE)), late(FIRST), late(MORE))[1]).toBeNull();
    expect(told(save(650_000, null, live(MORE)), late(FIRST), late(MORE))[2]).toContain('➕ Click: 30 000 UZS (1 платёж)');
    // A day saved before it had any.
    expect(told(save(0, null, live(NOTHING)), late(FIRST))[1]).toContain('➕ Click: 470 000 UZS (3 платежа)\n➕ Payme: 146 000 UZS (4 платежа)');
  });

  it('payments that only moved to or from the day with a close: nothing, whatever the day has now', () => {
    const moved = (toldNow: ServiceTotals[]): Event => ({ kind: 'late', live: { ...live(MORE), toldNow } });
    expect(told(count(), save(616_000, FIRST), moved(FIRST))[2]).toBeNull();
    // One arrived too: it alone is what was added.
    expect(told(count(), save(616_000, FIRST), moved(totals(471_000, 4)))[2]).toContain('💰 Всего: 646 000 UZS (8 платежей)\n🕓 С 06:00 до 23:40\n➕ Click: 1 000 UZS (1 платёж)');
  });

  it('gives the whole again when the count\'s message was refused', () => {
    expect(told({ ...count(), result: 'failed' }, save(650_000, FIRST))[1]).toBe(`${FULL}\n${TERMINAL}`);
    expect(told({ ...count(), result: 'failed' }, count())[1]).toBe(FULL);
  });

  describe('on a day whose Terminal comes from the approved reports (265)', () => {
    const missing: DayTerminal = { terminal_kind: 'missing', amount: 0 };
    const report: DayTerminal = { terminal_kind: 'report', amount: 650_000 };
    const MISSING = '⚠️ Терминал: 0, нет отчёта. Отправьте фото с подписью /terminal 25.12.2026';

    it('a save without a report says that Terminal is missing and compares nothing, also on a day without online payments', () => {
      expect(told({ ...save(0), saved: missing })).toEqual([`${FULL}\n${MISSING}`]);
      expect(told({ ...save(0, null, live(NOTHING)), saved: missing })).toEqual([`${DATE}${MISSING}`]);
      expect(told({ ...save(0, null, live(NOTHING)), saved: { terminal_kind: null, amount: 0 } })).toEqual([null]);
      const auto = { qr_kind: 'auto' as const, qr_income: 616_000, services: FIRST, counted_from: FROM, counted_until: UNTIL };
      expect(told({ kind: 'save', terminal: 0, saved: missing, ...auto })[0]).toMatch(new RegExp(`QR: 616 000 UZS\\n${MISSING.replaceAll('/', '\\/')}$`));
      expect(told({ kind: 'save', terminal: 0, saved: missing, qr_kind: 'auto', qr_income: null })[0]).toMatch(/не посчитаны[\s\S]*нет отчёта/);
    });

    it('a photo approved before that message went out is in it', () => {
      expect(told({ ...save(0), saved: report })).toEqual([`${FULL}\n${TERMINAL}`]);
    });

    it('a later approval or cancel is left to the payments bot\'s own notice, so the group is told once', () => {
      expect(told({ ...save(0), saved: missing }, { ...edit(650_000), saved: report }, { ...edit(0), saved: missing }).slice(1)).toEqual([null, null]);
      // A typed one is told here as before.
      expect(told(save(616_000), { ...edit(650_000), saved: { terminal_kind: null, amount: 650_000 } })[1]).toBe(`${MARK}${DATE}${TERMINAL}`);
    });
  });

  describe('on a day whose QR amount the app counts (243)', () => {
    const own = (services: ServiceTotals[]) => ({ services, counted_from: FROM, counted_until: UNTIL });
    const saved = (income: number | null, terminal = 90_000, services: ServiceTotals[] | null = FIRST): Event => ({ kind: 'save', qr_kind: 'auto', qr_income: income, terminal, ...(services ? own(services) : {}) });
    const edited = (income: number | null, terminal = 90_000, services: ServiceTotals[] | null = null): Event => ({ ...saved(income, terminal, services), kind: 'edit' });
    const QR_FULL = `${FULL.replace('Онлайн-оплаты', 'QR-оплаты')}\n✅ Записано в доход как QR: 616 000 UZS\n🏧 Терминал без QR: 90 000 UZS`;
    const UNCOUNTED = '⚠️ QR-оплаты за 25 декабря не посчитаны, доход дня без них\n🔁 Откройте этот день в кассе и нажмите «Посчитать ещё раз»';

    it('says what went into the income, and never compares it with Terminal', () => {
      expect(told(saved(616_000))).toEqual([QR_FULL]);
      expect(told(saved(616_000), edited(616_000, 5_000))).toEqual([QR_FULL, null]);
      expect(told(saved(0, 90_000, NOTHING))[0]).toBe('💳 QR-оплаты за 25 декабря\n🔵 Click: нет данных\n🕓 С 06:00 до 23:40\n⚠️ За этот день в приложение не пришло ни одной онлайн-оплаты: проверьте бота\n✅ Записано в доход как QR: 0 UZS\n🏧 Терминал без QR: 90 000 UZS');
    });

    it('warns only when no source had a payment', () => {
      const [text] = told(saved(100, 5, [{ name: 'Click', count: 1, total: 100 }, { name: 'Payme', count: 0, total: 0 }]));
      expect(text).toContain('🟢 Payme: нет данных');
      expect(text).not.toContain('проверьте бота');
    });

    it('says once that it could not be counted, and then what it is', () => {
      expect(told(saved(null, 90_000, null), edited(null, 80_000), edited(616_000, 90_000, FIRST))).toEqual([UNCOUNTED, null, MARK + QR_FULL]);
    });

    it('says that a payment which came after the save is not in the income', () => {
      const [, text] = told(saved(616_000), late(MORE, UNTIL));
      expect(text).toContain('🔄 Обновление\n💳 QR-оплаты за 25 декабря');
      expect(text).toContain('➕ Click: 30 000 UZS (1 платёж)\n✅ Записано в доход как QR: 616 000 UZS\n⚠️ Поступило после сохранения дня: в доход не вошло');
    });

    it('starts every line with an emoji', () => {
      const texts = [...told(saved(616_000), late(MORE)), ...told(saved(null, 1, null)), ...told(saved(0, 1, NOTHING))];
      for (const line of texts.join('\n').split('\n')) expect(line).toMatch(/^\p{Extended_Pictographic}/u);
    });
  });

  it('every line starts with an emoji', () => {
    const texts = told(save(650_000), edit(1), late(MORE)).join('\n').split('\n');
    for (const line of texts) expect(line).toMatch(/^\p{Extended_Pictographic}/u);
  });
});

it('compares and subtracts totals per service, to the tiyin', () => {
  const [before, after] = [[{ name: 'Click', count: 1, total: 0.1 }], [{ name: 'Click', count: 2, total: 0.3 }, { name: 'Payme', count: 0, total: 0 }]];
  expect(addedPayments(before, after)).toEqual([{ name: 'Click', count: 1, total: 0.2 }]);
  expect([sameTotals(before, after), sameTotals([], [after[1]]), sameTotals(before, [{ name: 'Payme', count: 1, total: 0.1 }])]).toEqual([false, true, false]);
});
