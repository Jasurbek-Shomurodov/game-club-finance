import { createElement, act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';
import ru from '@/messages/ru.json';
import uz from '@/messages/uz.json';
import type { OnlinePaymentsDay, OnlinePaymentsMonth } from '@/lib/usecases/onlinePayments';

interface Request { clubId: string; date: string; resolve: (day: unknown) => void; reject: (error: Error) => void }
const requests = vi.hoisted(() => [] as Request[]);
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/lib/dailyCashApi', () => ({
  requestOnlinePaymentsDay: (clubId: string, date: string) => new Promise((resolve, reject) => { requests.push({ clubId, date, resolve, reject }); }),
  requestOnlinePaymentsMonth: vi.fn(),
}));

import { OnlinePaymentsCard } from './OnlinePaymentsCard';
import { MonthRows, PaymentRows } from './OnlinePaymentsDialogs';
import { useOnlinePaymentsDay, type OnlinePaymentsDayState } from './useOnlinePaymentsDay';

const MESSAGES = { en, ru, uz };
const DATE = '2026-12-25';
const service = (name: string, count: number, total: number, firstDate: string | null = '2026-12-01') => ({ name, count, total, firstDate });
const DAY: OnlinePaymentsDay = {
  use: 'linked', date: DATE, range: { from: '2026-12-24T19:00:00.000Z', until: '2026-12-25T18:40:00.000Z' }, end: 'open', count: 4, total: 616_000,
  services: [service('Click', 3, 470_000), service('Payme', 1, 146_000), service('Beepul', 0, 0, null)], flags: 0, unapproved: [], waitingFor: null, next: null,
};

function text(node: ReactNode, locale: keyof typeof MESSAGES = 'en') {
  const html = renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone="Asia/Tashkent">{node}</NextIntlClientProvider>);
  // Rolling figures: their final text only, as a screen reader gets it.
  return html.replaceAll(/<roll-chars.*?<\/roll-chars>/g, '').replaceAll(/<[^>]+>/g, '|').replaceAll(/\|+/g, '|').replaceAll(/[\u00a0\u202f]/g, ' ');
}
function card(day: Partial<OnlinePaymentsDay> | null = {}, { terminal = null as number | null, qr = null as { saved: number | null; isTyped: boolean } | null, error = false, owner = true, month = true, locale = 'en' as keyof typeof MESSAGES } = {}) {
  const payments: OnlinePaymentsDayState = { day: day && { ...DAY, ...day }, use: 'linked', error, unread: error, refreshing: false, refresh: async () => undefined };
  return text(<OnlinePaymentsCard clubId="club" date={DATE} today={DATE} payments={payments} terminal={terminal} qr={qr} showPayments={owner} showMonth={month} onSelectDate={() => undefined} />, locale);
}

describe('the online payments card', () => {
  it('shows the day so far, each source and the moments on the clubs\' clock', () => {
    const shown = card();
    expect(shown).toContain('|Still open|');
    expect(shown).toContain('|Total so far|616 000|UZS|4 payments|Click|470 000|UZS|3 payments|Payme|146 000|UZS|1 payment|Beepul|No data|No payment from it yet|');
    expect(shown).toContain('|Counted from 25 December 2026 · 12:00 AM to 25 December 2026 · 11:40 PM|');
    expect(shown).not.toContain('Terminal');
    const closed = card({ end: 'closed' });
    expect(closed).toContain('|Total|616 000|');
    expect(closed).not.toContain('Still open');
  });

  it('says what came since the closing and which date it counts for, once the next day is current', () => {
    const next = { date: '2026-12-26', from: '2026-12-25T18:40:00.000Z', count: 2, total: 67_000 };
    expect(card({ end: 'closed', next })).toContain('|Since the closing, 25 December 2026 · 11:40 PM: 67 000 UZS, 2 payments. They count for 26 December 2026.|');
    expect(card({ end: 'closed', next: { ...next, count: 0, total: 0 } })).toContain('|No payments since the closing, 25 December 2026 · 11:40 PM. New ones count for 26 December 2026.|');
    expect(card({ end: 'closed', next }, { locale: 'ru' })).toContain('67 000 сум, 2 платежа. Они считаются за 26 декабря 2026.|');
    for (const none of [card({ end: 'closed' }), card({ end: 'closed', next, services: [] })]) expect(none).not.toContain('the closing');
  });

  it('says that the day before is not closed yet and has the payments, with a button that opens it', () => {
    const waiting = { range: null, end: 'open' as const, services: [], count: 0, total: 0, waitingFor: '2026-12-24' };
    expect(card(waiting)).toContain('|No data|24 December 2026 is not closed yet, so new payments still count for it. This day begins when it is closed.|Open 24 December 2026|');
    expect(card(waiting)).not.toContain('Still open');
    expect(card(waiting, { locale: 'ru' })).toContain('|24 декабря 2026 ещё не закрыт, поэтому новые платежи считаются за него.');
    expect(card(waiting, { locale: 'uz' })).toContain('hali yopilmagan');
  });

  it('has no data, never 0, with the reason', () => {
    const none = { count: 0, total: 0 };
    const before = card({ ...none, end: 'cutoff', services: [service('Click', 0, 0, '2026-12-26'), service('Payme', 0, 0)] });
    expect(before).toContain('|Total|No data|Click|No data|Data only from 26 December 2026|Payme|No data|No payments this day|');
    expect(before).toContain('Nothing tells when this day was closed');
    expect(before).not.toMatch(/\|0\|/);
    // Nothing behind the total to open.
    expect(before).not.toContain('|Payments|');
    expect(card({ ...none, services: [] })).toContain('|No data|This club has no linked payments group with a known service.|');
    expect(card({ ...none, services: [], range: null })).toContain('|No data|The day has only just begun');
  });

  it('says when a day may not be whole and what is not counted, in the button\'s words', () => {
    const shown = card({ services: [service('Click', 4, 616_000, DATE)], flags: 2, unapproved: [{ name: 'Uzum', count: 1, total: 5_000 }] });
    expect(shown).toContain('|Click: the first payment ever is of this day');
    expect(shown).toContain('|2 payment messages to check by hand, not counted|New service Uzum: 5 000 UZS, not counted|');
  });

  it('compares the saved Terminal amount in neutral words', () => {
    expect(card({}, { terminal: 700_000 })).toContain('|Terminal in the saved entry|700 000|UZS|Terminal is 84 000 UZS more than the online payments.|Terminal can also hold card payments taken in the club.|');
    expect(card({}, { terminal: 600_000 })).toContain('|Terminal is 16 000 UZS less than the online payments.|');
    expect(card({ total: 616_000.4 }, { terminal: 616_000 })).toContain('|Terminal is equal to the online payments.|');
    const alone = card({ count: 0, total: 0, services: [service('Click', 0, 0)] }, { terminal: 600_000 });
    expect(alone).toContain('|600 000|UZS|There are no online payments to compare it with.|');
    expect(alone).not.toContain('less than');
  });

  it('on a day with the QR field says that they are income there, and compares them with QR instead of Terminal', () => {
    const open = card({}, { qr: { saved: null, isTyped: false } });
    expect(open).toContain('They are part of the income in the QR field, not in Terminal.');
    expect(open).not.toMatch(/checking only|in the saved entry/);
    const saved = card({}, { terminal: 5, qr: { saved: 616_000, isTyped: false } });
    expect(saved).toContain('|QR in the saved entry|616 000|UZS|QR is equal to the online payments.|QR is fixed when the day is saved.');
    expect(saved).not.toContain('Terminal in the saved entry');
    expect(card({}, { qr: { saved: 470_000, isTyped: false } })).toContain('|QR is 146 000 UZS less than the online payments.|');
    expect(card()).toContain('For checking only, not part of any income.');
  });

  it('on a day whose QR is typed says that they are for checking it only', () => {
    const typed = card({}, { terminal: 5, qr: { saved: 470_000, isTyped: true } });
    expect(typed).toContain('For checking only: the QR payments of this day are typed by hand.');
    expect(typed).toContain('|QR in the saved entry|470 000|UZS|QR is 146 000 UZS less than the online payments.|QR was typed by hand. The bot may not have heard every payment of this day.|');
    expect(typed).not.toMatch(/part of the income|fixed when the day is saved|Terminal/);
    // Its group was unlinked: what was saved stays to look at (CASH-R70).
    expect(card({ use: 'history' }, { qr: { saved: null, isTyped: true } })).toContain('|Total so far|616 000|');
    for (const locale of ['ru', 'uz'] as const) expect(card({}, { qr: { saved: 1, isTyped: true }, locale })).toContain(MESSAGES[locale].dailyCash.onlineDay.descriptionQrTyped);
  });

  it('gives the payments to an owner, and the days to who sees the month', () => {
    expect(card()).toContain('|Payments|By day|');
    expect(card({}, { owner: false })).not.toContain('|Payments|');
    expect(card({}, { owner: false })).toContain('|By day|');
    expect(card({}, { owner: false, month: false })).not.toContain('|By day|');
  });

  it('has its own loading and error, with no figure in either', () => {
    expect(card(null, { terminal: 5 })).not.toMatch(/Total|Terminal/);
    const failed = card({}, { error: true, terminal: 5 });
    expect(failed).toContain('Could not load the online payments. The form works without them.');
    expect(failed).toContain('Retry');
    expect(failed).not.toMatch(/616 000|Still open|Terminal/);
  });

  it('has its words in every language', () => {
    expect(card({}, { locale: 'ru', terminal: 700_000 })).toContain('|Терминал больше онлайн-оплат на 84 000 сум.|');
    expect(card({}, { locale: 'uz', terminal: 700_000 })).toContain('|Hozirgacha jami|616 000|');
    for (const other of [ru, uz]) expect(Object.keys(other.dailyCash.onlineDay)).toEqual(Object.keys(en.dailyCash.onlineDay));
  });
});

describe('the payments behind the total', () => {
  const payments = [
    { paid_at: '2026-12-25T18:39:00Z', source: 'Payme', amount: 146_000, payment_id: 'pay2' }, { paid_at: '2026-12-25T10:00:00Z', source: 'Click', amount: 470_000, payment_id: 'pay1' },
  ];
  const rows = (day: OnlinePaymentsDay) => text(<PaymentRows payments={payments} day={day} refreshing={false} onRefresh={async () => undefined} />);

  it('are listed under their sum, which is the card\'s', () => {
    const shown = rows({ ...DAY, count: 2 });
    expect(shown).toContain('|Total|616 000|UZS|2 payments|');
    expect(shown).toMatch(/25 December 2026 · 11:39 PM\|.*Payme\|.*146 000\|.*pay2\|.*470 000\|.*pay1\|/);
    expect(shown).not.toContain('have changed');
  });

  it('say when they are not the card\'s any more', () => {
    expect(rows({ ...DAY, count: 1, total: 470_000 })).toContain('|The payments have changed since the card&#x27;s total was read.|Update|');
  });
});

it('the month compares each day with the field its payments are in', () => {
  const month: OnlinePaymentsMonth = {
    range: { from: '2026-12-01', to: '2026-12-26' }, firstDate: '2026-12-01', count: 6, total: 600_000,
    days: [
      { date: '2026-12-24', count: 2, total: 100_000, terminal: 130_000 }, { date: '2026-12-25', count: 2, total: 200_000, terminal: 7_000, qr: 180_000 }, { date: '2026-12-26', count: 2, total: 300_000, terminal: 8_000, qr: null },
    ],
  };
  const shown = text(<MonthRows month={month} today="2026-12-26" onSelectDate={() => undefined} />);
  expect(shown).toContain('|In the entry|');
  expect(shown).toMatch(/130 000\|.*Terminal\|.*30 000/);
  expect(shown).toMatch(/180 000\|.*QR Code\|.*20 000/);
  expect(shown).toMatch(/Not counted\|QR Code\|/);
  // Terminal of a day with the field is not what its payments are compared with.
  expect(shown).not.toMatch(/\|7 000\||\|8 000\|/);
});

it('the month has its total on top and its days newest first, without data or an entry never 0', () => {
  const month: OnlinePaymentsMonth = {
    range: { from: '2026-12-01', to: '2026-12-25' }, firstDate: '2026-12-24', count: 3, total: 900_000,
    days: [
      { date: '2026-12-23', count: 0, total: 0, terminal: 50_000 }, { date: '2026-12-24', count: 2, total: 300_000, terminal: 250_000 }, { date: '2026-12-25', count: 1, total: 600_000, terminal: null },
    ],
  };
  const shown = text(<MonthRows month={month} today={DATE} onSelectDate={() => undefined} />);
  expect(shown).toContain('|Total for 1 – 25 December 2026|900 000|UZS|3 payments. Data only from 24 December 2026|');
  const days = shown.split('|25 December 2026|')[1];
  expect(days).toMatch(/600 000\|.*No entry\|.*24 December 2026\|.*300 000\|.*250 000\|.*\u221250 000\|.*23 December 2026\|.*No data\|.*50 000\|/);
  expect(days.split('|23 December 2026|')[1]).not.toMatch(/\|\+|\u2212|\|0\|/);
  expect(shown).not.toContain('From the closing');

  // Today is closed: the day after it is there, and the form does not open it.
  const next = { ...month, range: { from: '2026-12-01', to: '2026-12-26' }, days: [...month.days, { date: '2026-12-26', count: 1, total: 5_000, terminal: null }] };
  const rows = renderToStaticMarkup(<NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Tashkent"><MonthRows month={next} today={DATE} onSelectDate={() => undefined} /></NextIntlClientProvider>).match(/<tr.*?<\/tr>/g)!.slice(1);
  expect(rows.map((row) => /^<tr[^>]* tabindex="0"/i.test(row))).toEqual([false, true, true, true]);
  expect(rows[0]).toContain('From the closing of the day before');
});

describe('useOnlinePaymentsDay', () => {
  const CONTAINER = {
    nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: null, textContent: '', addEventListener() {}, removeEventListener() {},
  } as unknown as Element;
  const page = { visibilityState: 'visible', listeners: new Set<() => void>(), addEventListener(_: string, run: () => void) { page.listeners.add(run); }, removeEventListener(_: string, run: () => void) { page.listeners.delete(run); } };
  let unmount: (() => void) | undefined;

  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined });
    vi.stubGlobal('document', page);
  });
  afterEach(() => { unmount?.(); unmount = undefined; requests.length = 0; page.visibilityState = 'visible'; });

  function start(clubId: string | null, date = DATE) {
    const result = { current: undefined as unknown as OnlinePaymentsDayState };
    function Probe(props: { clubId: string | null; date: string }) {
      result.current = useOnlinePaymentsDay(props.clubId, props.date);
      return null;
    }
    const root = createRoot(CONTAINER);
    const show = (club: string | null, day: string) => act(() => root.render(createElement(Probe, { clubId: club, date: day })));
    show(clubId, date);
    unmount = () => act(() => root.unmount());
    return { result, show };
  }

  it('drops an answer for another date or club than the picked one', async () => {
    const { result, show } = start('club');
    show('club', '2026-12-24');
    show('other', '2026-12-24');
    expect(requests.map(({ clubId, date }) => [clubId, date])).toEqual([['club', DATE], ['club', '2026-12-24'], ['other', '2026-12-24']]);
    await act(async () => { requests[0].resolve(DAY); requests[1].resolve({ ...DAY, date: '2026-12-24' }); });
    expect(result.current.day).toBeNull();
    const last = { ...DAY, date: '2026-12-24', total: 1 };
    await act(async () => requests[2].resolve(last));
    expect(result.current.day).toEqual(last);
  });

  it('never shows the last day\'s figures under a new date, also when its reads fail', async () => {
    const { result, show } = start('club');
    await act(async () => requests[0].resolve(DAY));
    expect(result.current.day).toEqual(DAY);
    show('club', '2026-12-24');
    expect(result.current.day).toBeNull();
    // Looked at again before the first answer came: the silent read takes its place, and fails.
    act(() => page.listeners.forEach((run) => run()));
    await act(async () => requests[2].reject(new Error('down')));
    expect(result.current).toMatchObject({ day: null, error: true });
    act(() => { void result.current.refresh(); });
    expect(result.current).toMatchObject({ day: null, error: false });
  });

  it('knows what the club has only once the server said it, and then on every day and visit', async () => {
    const { result, show } = start('new');
    expect(result.current.use).toBeNull();
    await act(async () => requests[0].resolve({ ...DAY, use: 'none' }));
    expect(result.current.use).toBe('none');
    // Another club is not known by it.
    show('second', DATE);
    expect(result.current.use).toBeNull();
    await act(async () => requests[1].resolve(DAY));
    expect(result.current.use).toBe('linked');
    // Another day, also when it cannot be read; and the page opened again.
    show('second', '2026-12-24');
    expect(result.current).toMatchObject({ use: 'linked', day: null });
    await act(async () => requests[2].reject(new Error('down')));
    expect(result.current).toMatchObject({ use: 'linked', day: null, error: true });
    unmount?.();
    expect(start('new').result.current.use).toBe('none');
    // A group was linked meanwhile.
    await act(async () => requests[3].resolve(DAY));
    unmount?.();
    expect(start('new').result.current.use).toBe('linked');
  });

  it('says that it could not read what the club has, until it can', async () => {
    const { result } = start('unread');
    await act(async () => requests[0].reject(new Error('down')));
    expect(result.current).toMatchObject({ use: 'failed', error: true });
    act(() => { void result.current.refresh(); });
    // The card stays while it tries again.
    expect(result.current).toMatchObject({ use: 'failed', error: false });
    await act(async () => requests[1].resolve({ ...DAY, use: 'none' }));
    expect(result.current).toMatchObject({ use: 'none', error: false });
  });

  it('reads again when the page is looked at and after a save, keeping the figures meanwhile, and nothing without a club', async () => {
    const { result, show } = start('club');
    await act(async () => requests[0].resolve(DAY));
    page.visibilityState = 'hidden';
    act(() => page.listeners.forEach((run) => run()));
    expect(requests).toHaveLength(1);
    page.visibilityState = 'visible';
    act(() => page.listeners.forEach((run) => run()));
    expect([requests.length, result.current.refreshing, result.current.day]).toEqual([2, true, DAY]);
    await act(async () => requests[1].resolve({ ...DAY, total: 700_000 }));
    expect(result.current).toMatchObject({ refreshing: false, day: { total: 700_000 } });
    show(null, DATE);
    act(() => page.listeners.forEach((run) => run()));
    expect([requests.length, result.current.day]).toEqual([2, null]);
  });
});
