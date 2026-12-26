import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';

const mocks = vi.hoisted(() => ({ useClub: vi.fn() }));
vi.mock('@/components/layout/DashboardShell', () => ({ useClub: mocks.useClub }));
vi.mock('@/components/i18n/AppLocaleContext', () => ({ useAppLocale: () => ({ locale: 'en' }) }));
vi.mock('@/lib/useClubQuery', () => ({ useClubQuery: () => ({ data: { available: true, link: null }, error: null }) }));

/** The section of a build with this NEXT_PUBLIC_TELEGRAM_OWNER_BOT_USERNAME. */
async function section(botName: string) {
  vi.stubEnv('NEXT_PUBLIC_TELEGRAM_OWNER_BOT_USERNAME', botName);
  vi.resetModules();
  const { OwnerTelegramSection } = await import('./OwnerTelegramSection');
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <OwnerTelegramSection />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => { mocks.useClub.mockReturnValue({ account: { userId: 'u1' }, memberships: [{ role: 'owner' }] }); });
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe('OwnerTelegramSection', () => {
  it('links to the payments bot, or to the owner bot when the build names one', async () => {
    expect(await section('')).toContain('@hoggish_hisobchi_bot answers about your clubs’ online payments');
    const named = await section('PixelOwnerBot');
    expect(named).toContain('@PixelOwnerBot');
    expect(named).not.toContain('hoggish_hisobchi_bot');
  });

  it('is only for an owner of some club', async () => {
    mocks.useClub.mockReturnValue({ account: { userId: 'u1' }, memberships: [{ role: 'admin' }] });
    expect(await section('')).toBe('');
  });
});
