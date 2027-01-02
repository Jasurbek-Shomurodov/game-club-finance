import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import en from '@/messages/en.json';
import ru from '@/messages/ru.json';
import uz from '@/messages/uz.json';
import { MONTH_CLOSE_UNKNOWN, type MonthCloseState } from '@/lib/supabase/monthCloses';
import { MonthCloseBar, MonthCloseSummary } from './MonthCloseBar';

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));

const OPEN: MonthCloseState = { close: null, supported: true };
const CLOSED: MonthCloseState = { close: { closedAt: '2027-01-02T09:00:00Z', closedByName: 'Jasurbek' }, supported: true };
const t = en.moneyTaken.monthClose;

function render(data: MonthCloseState, props: Partial<ComponentProps<typeof MonthCloseBar>> = {}, read: { loading?: boolean; error?: boolean } = {}, locale: 'en' | 'ru' | 'uz' = 'en') {
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale, setLocale: () => undefined }}>
      <NextIntlClientProvider locale={locale} messages={{ en, ru, uz }[locale]} timeZone="Asia/Tashkent">
        <MonthCloseBar
          clubId="club-1" clubName="Pixel, North 1" month="2026-12" isOwner left={{ game_club: 0, bar: 0 }} disabled={false} showToast={() => undefined}
          query={{ data, loading: false, refreshing: false, error: false, reload: async () => undefined, setData: () => undefined, ...read }}
          {...props}
        />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

describe('MonthCloseBar (OWN-R68)', () => {
  it('offers the owner to close an open month, and to reopen a closed one, naming who closed it', () => {
    const open = render(OPEN);
    expect(open).toContain('December 2026 is not closed');
    expect(open).toContain(`>${t.close}<`);
    const closed = render(CLOSED);
    expect(closed).toContain('December 2026 is closed');
    expect(closed).toContain('Closed by Jasurbek, 2 January 2027');
    expect(closed).toContain(`>${t.reopen}<`);
    expect(closed).not.toContain(`>${t.close}<`);
  });

  it('shows a member that the month is closed, with no button, and nothing while it is open', () => {
    expect(render(CLOSED, { isOwner: false })).toContain('Closed by Jasurbek');
    expect(render(CLOSED, { isOwner: false })).not.toContain('<button');
    expect(render(OPEN, { isOwner: false })).toBe('');
  });

  it('shows nothing before migration 278, and a retry when the read failed', () => {
    expect(render(MONTH_CLOSE_UNKNOWN)).toBe('');
    expect(render(MONTH_CLOSE_UNKNOWN, {}, { error: true })).toContain(t.loadError);
    expect(render(MONTH_CLOSE_UNKNOWN, {}, { loading: true })).not.toContain(t.close);
  });

  it('waits for the month\'s figures before closing, never before reopening', () => {
    expect(render(OPEN, { disabled: true })).toMatch(/<button[^>]* disabled=""/);
    expect(render(CLOSED, { disabled: true })).not.toMatch(/<button[^>]* disabled=""/);
  });

  it.each(['ru', 'uz'] as const)('speaks %s', (locale) => {
    const messages = { ru, uz }[locale].moneyTaken.monthClose;
    expect(render(OPEN, {}, {}, locale)).toContain(messages.close);
    expect(render(CLOSED, {}, {}, locale)).toContain(messages.reopen);
  });
});

it('the question names the club and lists what is unfinished', () => {
  const html = renderToStaticMarkup(<MonthCloseSummary clubName="Pixel, North 1" intro={t.closeConfirm} notes={['Days not closed yet: 9, 30–31']} />);
  expect(html).toContain('Pixel, North 1');
  expect(html).toContain('<li>Days not closed yet: 9, 30–31</li>');
  expect(renderToStaticMarkup(<MonthCloseSummary clubName="Pixel" intro={t.closeConfirm} notes={[]} />)).not.toContain('<ul');
});
