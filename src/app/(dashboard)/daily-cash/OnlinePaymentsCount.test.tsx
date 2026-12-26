import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '@/messages/en.json';
import ru from '@/messages/ru.json';
import uz from '@/messages/uz.json';
import type { CountInUse } from '@/lib/onlinePaymentsCount';
import { OnlinePaymentsCount } from './OnlinePaymentsCount';
import type { OnlinePaymentsCountState } from './useOnlinePaymentsCount';

const COUNT: CountInUse = {
  status: 'counted', id: 'count-1', total: 616_000, countedFrom: '2026-12-25T04:00:00Z', countedUntil: '2026-12-25T18:40:00Z', clubId: 'club', date: '2026-12-25', receivedAt: 0, inEntry: 'none',
  services: [{ name: 'Click', count: 3, total: 470_000 }, { name: 'Payme', count: 1, total: 146_000 }, { name: 'Beepul', count: 0, total: 0 }],
  flags: 2, unapproved: [{ name: 'Uzum', count: 1, total: 5_000 }],
};
const MESSAGES = { en, ru, uz };

function render(state: Partial<OnlinePaymentsCountState> = {}, { locale = 'en' as keyof typeof MESSAGES, disabled = false, canCount = true } = {}) {
  const payments = { current: null, counting: false, nothing: null, question: null, ...state } as OnlinePaymentsCountState;
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone="Asia/Tashkent">
      <OnlinePaymentsCount payments={payments} canCount={canCount} disabled={disabled} onSelectDate={() => undefined} />
    </NextIntlClientProvider>,
  );
  return { html, text: html.replaceAll(/<[^>]+>/g, '|').replaceAll(/\|+/g, '|').replaceAll('\u00a0', ' ') };
}

describe('the count under Terminal', () => {
  it('shows what the total is made of, up to when, and what is not in it', () => {
    const { text } = render({ current: COUNT });
    expect(text).toContain('|Click: 470 000 UZS (3 payments)|Payme: 146 000 UZS (1 payment)|Beepul: no data|Online payments from 25 December 2026');
    expect(text).toContain('|2 payment messages to check by hand, not counted|New service Uzum: 5 000 UZS, not counted|');
  });

  it('has its words in every language', () => {
    expect(render({ current: COUNT }, { locale: 'ru' }).text).toContain('|Посчитать|Click: 470 000 сум (3 платежа)|Payme: 146 000 сум (1 платёж)|Beepul: нет данных|');
    expect(render({ current: COUNT }, { locale: 'uz' }).text).toContain('|Hisoblash|Click: 470 000 so');
    expect(Object.keys(ru.dailyCash.onlinePayments)).toEqual(Object.keys(en.dailyCash.onlinePayments));
    expect(Object.keys(uz.dailyCash.onlinePayments)).toEqual(Object.keys(en.dailyCash.onlinePayments));
  });

  it('says why nothing was filled in, with what was seen but not counted', () => {
    expect(render({ nothing: { status: 'no_payments', flags: 1, unapproved: [] } }).text)
      .toContain('|No online payments for this day. The amount was not changed.|1 payment message to check by hand, not counted|');
    expect(render({ nothing: { status: 'no_group', flags: 0, unapproved: [] } }).text).toContain('no linked payments group');
    expect(render({ nothing: { status: 'failed' } }).text).toContain('Could not count the online payments. The amount was not changed.');
    expect(render({ nothing: { status: 'signed_out' } }).text).toContain('Sign in again.');
    expect(render({ nothing: { status: 'locked' } }).text).toContain('This day can no longer be changed');
  });

  it('names the day before when that comes first, with a button that opens it', () => {
    const nothing = { status: 'day_before_open' as const, date: '2026-12-24' };
    expect(render({ nothing }).text).toContain('|Close 24 December 2026 first: it has no entry yet, so the payments still count for it. Nothing was counted, and you can type the amount yourself.|Open 24 December 2026|');
    expect(render({ nothing: { ...nothing, status: 'day_before_unclear' } }).text).toMatch(/\|Count 24 December 2026 first and save it: .*\|Open 24 December 2026\|/);
    // Also to an admin who may not change that day any more.
    for (const [locale, owner] of [['en', 'If you can no longer change that day, the owner can do it.'], ['ru', 'Если вам уже нельзя менять этот день, это может сделать владелец.'], ['uz', 'Agar siz bu kunni endi o‘zgartira olmasangiz, buni klub egasi qila oladi.']] as const) {
      expect(render({ nothing: { ...nothing, status: 'day_before_unclear' } }, { locale }).text).toContain(owner);
    }
    expect(render({ nothing }, { locale: 'ru' }).text).toContain('|Сначала закройте 24 декабря 2026: ');
    expect(render({ nothing }, { locale: 'uz' }).text).toMatch(/\|Avval .*2026.* kunini yoping: .*kunini ochish\|/);
    expect(render({ nothing: { status: 'locked' } }).text).not.toContain('Open');
  });

  it('is not there without a linked group, except what a count already in the form was made of', () => {
    expect(render({}, { canCount: false }).html).toBe('');
    const { html, text } = render({ current: COUNT }, { canCount: false });
    expect(html).not.toContain('<button');
    expect(text).toContain('|Click: 470 000 UZS (3 payments)|');
    expect(render({ nothing: { status: 'no_group', flags: 0, unapproved: [] } }, { canCount: false }).text).toContain('no linked payments group');
  });

  it('never submits the form, and cannot be tapped while saving, locked or counting', () => {
    expect(render().html).toContain('type="button"');
    expect(render().html).not.toContain('disabled=""');
    expect(render({}, { disabled: true }).html).toContain('disabled=""');
    const counting = render({ counting: true });
    expect(counting.html).toContain('disabled=""');
    expect(counting.text).toContain('Counting…');
  });
});
