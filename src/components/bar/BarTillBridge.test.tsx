import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import en from '@/messages/en.json';
import ru from '@/messages/ru.json';
import uz from '@/messages/uz.json';
import type { BarTillBridgeLine } from '@/lib/calculations/barTillBridge';
import { formatCurrency } from '@/lib/formatters';
import { BarTillBridge, BarTillBridgeSkeleton } from './BarTillBridge';

const render = (node: ReactNode, messages: typeof en = en, locale = 'en') => renderToStaticMarkup(
  <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Tashkent">{node}</NextIntlClientProvider>,
);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** The owner's December: what was in the till on 30 November, December's bar left, what was collected, the till now. */
const december: BarTillBridgeLine[] = [
  { key: 'carriedIn', amount: 2_563_491, date: '2026-12-01' },
  { key: 'periodLeft', amount: 1_589_862 },
  { key: 'collected', amount: -1_500_000 },
  { key: 'tillNow', amount: 2_653_353 },
];

describe('BarTillBridge', () => {
  it("goes from the period's bar left to the till now, in order, ending in the till's figure", () => {
    const shown = text(render(<BarTillBridge lines={december} period="December 2026" />));
    const order = [
      'From bar left for December 2026 to the till now',
      'In the till before 1 December 2026',
      'Bar left for December 2026',
      'Collected from the bar till',
      'In the bar till now',
    ].map((label) => shown.indexOf(label));
    expect(order.every((index) => index >= 0), shown).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // The figures as they are, each line on the way signed.
    expect(shown).not.toContain(`+${formatCurrency(1_589_862)}`);
    expect(shown).toContain(formatCurrency(-1_500_000));
    expect(shown).toContain(formatCurrency(2_653_353));
    // No line adds stock bought after the last count back (225): the till takes it off on its own day.
    expect(shown).not.toContain('after the last count');
  });

  it('opens the records behind a line that has them and leaves the rest plain', () => {
    const html = render(<BarTillBridge lines={december} period="December 2026" links={{ collected: '/collected?from=2026-12-01&to=2026-12-31' }} />);
    expect(html).toContain('href="/collected?from=2026-12-01&amp;to=2026-12-31"');
    expect((html.match(/<a /g) ?? []).length).toBe(1);
  });

  it("names the owner's withdrawals and opens Owner Profit only for a member who may open it, else folds them into a plain neutral line", () => {
    const lines: BarTillBridgeLine[] = [
      { key: 'periodLeft', amount: 500_000 },
      { key: 'withdrawals', amount: -200_000 },
      { key: 'tillNow', amount: 300_000 },
    ];
    const links = { withdrawals: '/money-taken' };
    const owner = render(<BarTillBridge lines={lines} period="December 2026" links={links} ownerWithdrawals />);
    expect(text(owner)).toContain('Taken by the owner from the till');
    expect(owner).toContain('href="/money-taken"');
    const member = render(<BarTillBridge lines={lines} period="December 2026" links={links} />);
    expect(text(member)).toContain('Other money taken from the till');
    expect(text(member)).not.toContain('Taken by the owner');
    expect(member).not.toContain('href=');
    // The same amount, so the lines still add up to the till.
    expect(text(member)).toContain(formatCurrency(-200_000));
  });

  it('says how much a till below zero is short by, in every language', () => {
    const lines: BarTillBridgeLine[] = [{ key: 'periodLeft', amount: -50_000 }, { key: 'tillNow', amount: -50_000 }];
    const amount = formatCurrency(50_000);
    for (const [messages, locale, short] of [[en, 'en', `short by ${amount} UZS`], [ru, 'ru', `не хватает ${amount} сум`], [uz, 'uz', `${amount} so'm yetishmaydi`]] as const) {
      const shown = text(render(<BarTillBridge lines={lines} period="X" />, messages as typeof en, locale)).replaceAll('&#x27;', "'");
      expect(shown).toContain(`${messages.bar.tillNow} ${short}`);
    }
  });

  it('names the month the money was carried over from in the language\'s own words, linked only when there is a link', () => {
    const lines: BarTillBridgeLine[] = [{ key: 'periodLeft', amount: 5 }, { key: 'carriedOver', amount: 700_000 }, { key: 'tillNow', amount: 700_005 }];
    for (const [messages, locale, label] of [
      [en, 'en', 'Carried over from November 2026'], [ru, 'ru', 'Перенесённый остаток за ноябрь 2026'], [uz, 'uz', 'Noyabr 2026 dan o‘tkazilgan'],
    ] as const) {
      const plain = render(<BarTillBridge lines={lines} period="X" />, messages as typeof en, locale);
      expect(text(plain)).toContain(`${label} +${formatCurrency(700_000)}`);
      expect(plain).not.toContain('href=');
    }
    expect(render(<BarTillBridge lines={lines} period="X" links={{ carriedOver: '/money-taken/history' }} />)).toContain('href="/money-taken/history"');
  });

  it('names every line, in every language', () => {
    const every: BarTillBridgeLine[] = [
      { key: 'carriedIn', amount: 1, date: '2026-12-01' },
      { key: 'periodLeft', amount: 2 },
      { key: 'beforeTillStart', amount: -3, date: '2026-12-01' },
      { key: 'carriedOver', amount: 5 },
      { key: 'collectedPaid', amount: 4 },
      { key: 'withdrawals', amount: -7 },
      { key: 'collected', amount: -8 },
      { key: 'afterPeriod', amount: 9, date: '2026-12-31' },
      { key: 'datedAfterToday', amount: -10 },
      { key: 'other', amount: -11 },
      { key: 'tillNow', amount: 12 },
    ];
    for (const [messages, locale] of [[en, 'en'], [ru, 'ru'], [uz, 'uz']] as const) {
      const shown = text(render(<BarTillBridge lines={every} period="X" />, messages as typeof en, locale));
      for (const key of ['collectedPaid', 'collected', 'datedAfterToday', 'other'] as const) {
        expect(shown).toContain(messages.bar.tillBridge[key]);
      }
      // The owner's withdrawals by their name only for a member who may open Owner Profit.
      expect(shown).toContain(messages.bar.tillBridge.otherTaken);
      expect(shown).not.toContain(messages.bar.tillBridge.withdrawals);
      const owners = text(render(<BarTillBridge lines={every} period="X" ownerWithdrawals />, messages as typeof en, locale));
      expect(owners).toContain(messages.bar.tillBridge.withdrawals);
      expect(owners).not.toContain(messages.bar.tillBridge.otherTaken);
      expect(shown).toContain(messages.bar.tillNow);
      // The help names the till's first day in the language's own words (230), never a date written into the copy.
      const help = render(<BarTillBridge lines={every} period="X" />, messages as typeof en, locale);
      expect(messages.bar.tillHint).toContain('{date}');
      expect(help).not.toContain('{date}');
      // Every line has its name, none falls back to its key.
      for (const line of every) expect(shown, `${locale} ${line.key}`).not.toContain(`bar.tillBridge.${line.key}`);
    }
  });

  it('starts the title and the period line with a capital where the language puts the period first', () => {
    const shown = text(render(<BarTillBridge lines={december} period="dekabr 2026" />, uz as typeof en, 'uz'));
    expect(shown).toContain('Dekabr 2026 qoldig‘idan hozirgi kassaga');
    expect(shown).toContain('Dekabr 2026 uchun bar qoldig‘i');
    expect(shown).not.toContain('dekabr 2026 uchun');
  });

  it('has a loading shape with one row per usual line', () => {
    const html = render(<BarTillBridgeSkeleton />);
    expect(html).toContain('aria-hidden="true"');
    expect((html.match(/max-w-\[60%\]/g) ?? []).length).toBe(4);
  });
});
