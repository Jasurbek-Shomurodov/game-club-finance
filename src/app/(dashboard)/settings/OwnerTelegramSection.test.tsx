import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';
import type { OwnerTelegramCardProps } from './OwnerTelegramCard';

const mocks = vi.hoisted(() => ({
  useClub: vi.fn(), setData: vi.fn(), setPageFailureNotices: vi.fn(),
  link: { current: null as unknown }, card: { current: null as unknown },
}));
vi.mock('@/components/layout/DashboardShell', () => ({ useClub: mocks.useClub }));
vi.mock('@/components/i18n/AppLocaleContext', () => ({ useAppLocale: () => ({ locale: 'en' }) }));
vi.mock('@/lib/useClubQuery', () => ({ useClubQuery: () => ({ data: { available: true, link: mocks.link.current }, error: null, setData: mocks.setData }) }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}), invalidateReadCache: vi.fn() }));
vi.mock('@/lib/supabase/ownerTelegram', () => ({ setPageFailureNotices: mocks.setPageFailureNotices }));
// What the section gives its card, which is drawn all the same: the repo has no DOM test environment to press its switch in.
vi.mock('./OwnerTelegramCard', async (original) => {
  const { OwnerTelegramCard } = await original<typeof import('./OwnerTelegramCard')>();
  return { OwnerTelegramCard: (props: OwnerTelegramCardProps) => { mocks.card.current = props; return <OwnerTelegramCard {...props} />; } };
});

/** The section of a build with this NEXT_PUBLIC_TELEGRAM_OWNER_BOT_USERNAME. */
async function section(botName: string, botCanWrite = true) {
  vi.stubEnv('NEXT_PUBLIC_TELEGRAM_OWNER_BOT_USERNAME', botName);
  vi.resetModules();
  const { OwnerTelegramSection } = await import('./OwnerTelegramSection');
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <OwnerTelegramSection botCanWrite={botCanWrite} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.link.current = null;
  mocks.useClub.mockReturnValue({ account: { userId: 'u1' }, memberships: [{ role: 'owner' }] });
});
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

  it('shows the switch for failed pages when the bot can write and the database keeps it', async () => {
    const link = { user_id: 'u1', telegram_user_id: 7, telegram_username: null, linked_at: '2027-01-01T08:00:00Z' };
    const shown = async (notify: boolean | null, botCanWrite = true) => {
      mocks.link.current = { ...link, notify_page_failures: notify };
      return (await section('', botCanWrite)).includes(messages.settings.ownerTelegram.pageFailures);
    };
    expect(await shown(false)).toBe(true);
    expect(await shown(null)).toBe(false);
    expect(await shown(false, false)).toBe(false);
  });

  it('shows the new state once it is saved, and keeps the old one when it is not', async () => {
    const link = { user_id: 'u1', telegram_user_id: 7, telegram_username: null, linked_at: '2027-01-01T08:00:00Z', notify_page_failures: false };
    mocks.link.current = link;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await section('');
    const { onSwitchPageFailures } = mocks.card.current as OwnerTelegramCardProps;
    mocks.setPageFailureNotices.mockRejectedValueOnce(new Error('offline'));
    onSwitchPageFailures(true);
    await vi.waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(mocks.setData).not.toHaveBeenCalled();
    mocks.setPageFailureNotices.mockResolvedValueOnce(undefined);
    onSwitchPageFailures(true);
    await vi.waitFor(() => expect(mocks.setData).toHaveBeenCalledWith({ available: true, link: { ...link, notify_page_failures: true } }));
    expect(mocks.setPageFailureNotices).toHaveBeenLastCalledWith({}, 'u1', true);
  });
});
