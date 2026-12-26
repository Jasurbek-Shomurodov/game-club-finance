import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '@/messages/en.json';
import ru from '@/messages/ru.json';
import uz from '@/messages/uz.json';
import type { QrField } from '@/lib/qrField';
import type { OnlinePaymentsDay } from '@/lib/usecases/onlinePayments';
import type { DailyCashEntry } from '@/types';
import { QrIncomeField, QrUncountedAlert } from './QrIncomeField';

const MESSAGES = { en, ru, uz };
type Locale = keyof typeof MESSAGES;
const DAY: OnlinePaymentsDay = {
  use: 'linked', date: '2026-12-25', range: { from: '2026-12-24T19:00:00.000Z', until: '2026-12-25T18:40:00.000Z' }, end: 'open', count: 4, total: 616_000,
  services: [{ name: 'Click', firstDate: '2026-12-01', count: 4, total: 616_000 }, { name: 'Payme', firstDate: null, count: 0, total: 0 }],
  flags: 0, unapproved: [], waitingFor: null, next: null, qr: { kind: 'auto', late: null },
};
const SAVED = {
  qr_kind: 'auto', qr_income: 470_000, qr_counted_from: '2026-12-24T19:00:00Z', qr_counted_until: '2026-12-25T18:00:00Z', qr_services: [{ name: 'Click', count: 3, total: 470_000 }],
} as DailyCashEntry;

function render(node: ReactNode, locale: Locale = 'en') {
  const html = renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone="Asia/Tashkent">{node}</NextIntlClientProvider>);
  const input = /<input[^>]*>/.exec(html)?.[0] ?? '';
  return {
    text: html.replaceAll(/<[^>]+>/g, '|').replaceAll(/\|+/g, '|').replaceAll(/[\u00a0\u202f]/g, ' '),
    value: /value="([^"]*)"/.exec(input)?.[1].replaceAll(/[\u00a0\u202f]/g, ' '),
    readOnly: /disabled=""/.test(input),
  };
}
const field = (state: QrField, { value = '', entry = null as DailyCashEntry | null, day = DAY as OnlinePaymentsDay | null, disabled = false, today = '2026-12-25', canRetry = true, locale = 'en' as Locale } = {}) => render(
  <QrIncomeField field={state} value={value} entry={entry} day={day} today={today} disabled={disabled} retrying={false} onChange={() => undefined} onRetry={canRetry ? () => undefined : undefined} onSelectDate={() => undefined} />,
  locale,
);

describe('the QR field', () => {
  it('counted by the app is read-only, with what the save would put in it and from what', () => {
    const { text, value, readOnly } = field({ status: 'preview', amount: 616_000 }, { value: '999' });
    expect([value, readOnly]).toEqual(['616 000', true]);
    expect(text).toContain('|QR Code|');
    expect(text).toContain('The amount is fixed when you save.');
    expect(text).toContain('Click: 616 000 UZS (4 payments)|Payme: no payments|Counted from 25 December 2026 · 12:00 AM to 25 December 2026 · 11:40 PM|');
  });

  it('once saved shows what was counted then, and what came later apart from it', () => {
    const { text, value, readOnly } = field({ status: 'counted', amount: 470_000 }, { entry: SAVED, day: { ...DAY, qr: { kind: 'auto', late: { count: 1, total: 146_000 } } } });
    expect([value, readOnly]).toEqual(['470 000', true]);
    expect(text).toContain('Click: 470 000 UZS (3 payments)|');
    expect(text).toContain('to 25 December 2026 · 11:00 PM|');
    expect(text).toContain('Came later and is not in the income: 146 000 UZS, 1 payment.');
  });

  it('with no payment from any source says before and after the save to check the bot; one empty source is only shown', () => {
    const none = DAY.services.map((service) => ({ ...service, count: 0, total: 0 }));
    const warning = 'No online payment reached the app this day: check the payments bot.';
    const before = field({ status: 'preview', amount: 0 }, { day: { ...DAY, count: 0, total: 0, services: none } });
    expect([before.value, before.text.includes(warning)]).toEqual(['0', true]);
    const saved = { ...SAVED, qr_income: 0, qr_services: [{ name: 'Click', count: 0, total: 0 }] } as DailyCashEntry;
    expect(field({ status: 'counted', amount: 0 }, { entry: saved }).text).toContain(warning);
    // One came later: the bot works, and that has its own words.
    expect(field({ status: 'counted', amount: 0 }, { entry: saved, day: { ...DAY, qr: { kind: 'auto', late: { count: 1, total: 5 } } } }).text).not.toContain(warning);
    for (const other of [field({ status: 'preview', amount: 616_000 }), field({ status: 'counted', amount: 470_000 }, { entry: SAVED }), field({ status: 'typed' }, { value: '0', day: { ...DAY, services: none } })]) {
      expect(other.text).not.toContain(warning);
    }
  });

  it('says nothing of it on a day that has only just begun, until it has lasted twelve hours or is over', () => {
    const services = DAY.services.map((service) => ({ ...service, count: 0, total: 0 }));
    const empty = (from: string, until: string) => ({ ...DAY, count: 0, total: 0, services, range: { from, until } });
    const says = (day: OnlinePaymentsDay, today = '2026-12-25') => /check the payments bot/.test(field({ status: 'preview', amount: 0 }, { day, today }).text);
    const start = '2026-12-25T01:00:00.000Z';
    expect(says(empty(start, '2026-12-25T04:00:00.000Z'))).toBe(false);
    expect(says(empty(start, '2026-12-25T12:59:59.000Z'))).toBe(false);
    expect(says(empty(start, '2026-12-25T13:00:00.000Z'))).toBe(true);
    // A short day whose cutoff has passed, as when the one before it was closed late.
    expect(says(empty('2026-12-25T15:00:00.000Z', '2026-12-26T01:00:00.000Z'), '2026-12-26')).toBe(true);
    // Once it is saved, a 0 is what the day has, however early that was.
    const saved = { ...SAVED, qr_income: 0, qr_counted_from: start, qr_counted_until: '2026-12-25T04:00:00Z', qr_services: [{ name: 'Click', count: 0, total: 0 }] } as DailyCashEntry;
    expect(field({ status: 'counted', amount: 0 }, { entry: saved }).text).toContain('check the payments bot');
  });

  it('typed is a plain amount that asks for 0, and is closed with the rest of the form', () => {
    const typed = field({ status: 'typed' }, { value: '0' });
    expect([typed.value, typed.readOnly]).toEqual(['0', false]);
    expect(typed.text).toContain('Type 0 if there were none.');
    expect(typed.text).not.toMatch(/Counted|Click: /);
    expect(field({ status: 'typed' }, { value: '5', disabled: true }).readOnly).toBe(true);
  });

  it('never opens for typing and never says 0 while it is not known who fills it or what it has', () => {
    for (const status of ['checking', 'unknown', 'uncounted'] as const) {
      const shown = field({ status }, { day: null, value: '5' });
      expect([shown.value, shown.readOnly], status).toEqual(['', true]);
    }
    expect(field({ status: 'unknown' }).text).toContain('|Read again|');
    expect(field({ status: 'unknown' }, { canRetry: false }).text).not.toContain('Read again');
    expect(field({ status: 'checking' }).text).not.toContain('Read again');
  });

  it('names the day before while it is not saved, with a button that opens it', () => {
    const { text } = field({ status: 'preview', amount: 5 }, { day: { ...DAY, waitingFor: '2026-12-24' } });
    expect(text).toContain('24 December 2026 is not saved yet.');
    expect(text).toContain('|Open 24 December 2026|');
  });

  it('has its words in every language', () => {
    for (const other of [ru, uz]) expect(Object.keys(other.dailyCash.qr)).toEqual(Object.keys(en.dailyCash.qr));
    for (const locale of ['ru', 'uz'] as const) expect(field({ status: 'typed' }, { locale }).text).toContain(MESSAGES[locale].dailyCash.qr.typed);
  });
});

describe('a day whose payments could not be counted', () => {
  const alert = (isCollected: boolean, isLocked: boolean) => render(<QrUncountedAlert isCollected={isCollected} isLocked={isLocked} saving={false} />).text;

  it('says its income is without them, with a button for who can still save the day', () => {
    expect(alert(false, false)).toMatch(/income is without them\. Count them again\.\|.*Count again/);
    expect(alert(false, true)).toContain('ask the owner to open it');
    expect(alert(true, true)).toContain('the owner has to reopen it first');
    for (const closed of [alert(false, true), alert(true, false), alert(true, true)]) expect(closed).not.toContain('Count again');
  });
});
