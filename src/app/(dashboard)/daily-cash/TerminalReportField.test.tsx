import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '@/messages/en.json';
import ru from '@/messages/ru.json';
import uz from '@/messages/uz.json';
import type { TerminalField } from '@/lib/terminalField';
import { TerminalMissingAlert, TerminalReportField } from './TerminalReportField';

const MESSAGES = { en, ru, uz };
type Locale = keyof typeof MESSAGES;

function render(node: ReactNode, locale: Locale = 'en') {
  const html = renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone="Asia/Tashkent">{node}</NextIntlClientProvider>);
  const input = /<input[^>]*>/.exec(html)?.[0] ?? '';
  return {
    text: html.replaceAll(/<[^>]+>/g, '|').replaceAll(/\|+/g, '|'),
    value: /value="([^"]*)"/.exec(input)?.[1].replaceAll(/[\u00a0\u202f]/g, ' '),
    placeholder: /placeholder="([^"]*)"/.exec(input)?.[1],
    readOnly: /disabled=""/.test(input),
  };
}
const field = (state: TerminalField, { withoutQr = false, locale = 'en' as Locale } = {}) => render(
  <TerminalReportField field={state} date="2026-12-31" withoutQr={withoutQr} retrying={false} onRetry={() => undefined} />, locale,
);

describe('Terminal from the approved reports', () => {
  const STATES: TerminalField[] = [
    { status: 'checking' }, { status: 'unknown' }, { status: 'preview', amount: 1_250_000, photos: 2 }, { status: 'preview', amount: null, photos: 0 },
    { status: 'report', amount: 900_000 }, { status: 'missing' }, { status: 'maintenance', amount: 5 },
  ];

  it('is closed for typing in every state, and shows a dash until it is known, and 0 once the day is saved without a report', () => {
    expect(STATES.map((state) => field(state)).map(({ value, placeholder, readOnly }) => [value || placeholder, readOnly])).toEqual([
      ['—', true], ['—', true], ['1 250 000', true], ['—', true], ['900 000', true], ['0', true], ['5', true],
    ]);
    // A report of 0 is said to be one.
    expect(field({ status: 'report', amount: 0 })).toMatchObject({ value: '0', text: expect.not.stringContaining('No terminal report') });
  });

  it('says where the amount comes from, and what to send when there is none', () => {
    expect(field(STATES[2]).text).toContain('From 2 approved report photos.');
    expect(field(STATES[3]).text).toContain('with the caption /terminal 31.12.2026 and approve it there');
    expect(field(STATES[4]).text).toContain('|From the approved report photos.');
    expect(field(STATES[5]).text).toContain('|No terminal report|');
    expect(field(STATES[6]).text).toContain('Set by maintenance.');
  });

  it('offers to read again only after a failed read, and says that it is without QR where the day has that field', () => {
    expect(STATES.map((state) => field(state).text.includes('|Read again|'))).toEqual([false, true, false, false, false, false, false]);
    expect(field(STATES[4], { withoutQr: true }).text).toContain(en.dailyCash.qr.terminalWithout);
    expect(field(STATES[4]).text).not.toContain(en.dailyCash.qr.terminalWithout);
  });

  it('warns that a day saved without a report counts as 0, can be closed, and is filled by a photo also after that', () => {
    const alert = (isCollected: boolean) => render(<TerminalMissingAlert date="2026-12-31" isCollected={isCollected} />).text;
    expect(alert(false)).toMatch(/Terminal counts as 0\. The day can be closed .*\/terminal 31\.12\.2026 .*also after closing/);
    expect(alert(true)).toMatch(/Terminal counts as 0\. The day is closed, but a photo can still fill it, and the owner does not have to reopen it.*\/terminal 31\.12\.2026/);
  });

  it('has its words in every language, with the same values in them', () => {
    const values = (text: string) => [...text.matchAll(/\{(\w+)/g)].map(([, name]) => name).sort();
    for (const other of [ru, uz]) {
      expect(Object.keys(other.dailyCash.terminalReport)).toEqual(Object.keys(en.dailyCash.terminalReport));
      for (const [key, text] of Object.entries(en.dailyCash.terminalReport)) {
        expect(new Set(values(other.dailyCash.terminalReport[key as keyof typeof en.dailyCash.terminalReport])), key).toEqual(new Set(values(text)));
      }
      expect(values(other.reports.collectionMarkTerminalMissing)).toEqual(['caption', 'date']);
    }
    for (const locale of ['ru', 'uz'] as const) expect(field({ status: 'missing' }, { locale }).text).toContain(MESSAGES[locale].dailyCash.terminalReport.missing);
  });
});
