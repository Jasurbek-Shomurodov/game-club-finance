import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import { ConnectedAppsCard, type ConnectedAppsCardProps } from './ConnectedAppsCard';
import { SettingsSkeleton } from './SettingsSkeleton';

const mocks = vi.hoisted(() => ({ useClub: vi.fn() }));
vi.mock('@/components/layout/DashboardShell', () => ({ useClub: mocks.useClub }));
import { ConnectedAppsSection } from './ConnectedAppsSection';

const t = messages.settings.connectedApps;
const noop = () => undefined;
const page = (children: React.ReactNode) => renderToStaticMarkup(
  <AppLocaleContext.Provider value={{ locale: 'en', setLocale: noop }}>
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">{children}</NextIntlClientProvider>
  </AppLocaleContext.Provider>,
);
const render = (props: Partial<ConnectedAppsCardProps> = {}) => page(
  <ConnectedAppsCard address="https://admin.example.test/api/mcp" status="ready" apps={[]} disconnecting={null} onCopy={noop} onDisconnect={noop} onRetry={noop} {...props} />,
);

afterEach(() => { vi.clearAllMocks(); });

describe('ConnectedAppsCard', () => {
  it('shows the address with Copy, and that nothing is connected', () => {
    const html = render();
    expect(html).toContain('https://admin.example.test/api/mcp');
    expect(html).toContain(`aria-label="${t.copy}"`);
    expect(html).toContain(t.empty);
  });

  it('lists each app with the day it was connected and its own Disconnect', () => {
    const html = render({ apps: [{ id: 'a', name: 'Claude', connectedAt: '2026-12-28T10:00:00Z' }, { id: 'b', name: '', connectedAt: '2026-12-01T10:00:00Z' }] });
    expect(html).toContain('Connected on 28 December 2026');
    expect(html).toContain('aria-label="Disconnect: Claude"');
    expect(html).toContain(`aria-label="Disconnect: ${t.unnamed}"`);
    expect(html).not.toContain(t.empty);
  });

  it('says connecting is not turned on while the OAuth server is off, not an error', () => {
    const html = render({ status: 'unavailable' });
    expect(html).toContain(t.unavailable);
    expect(html).toContain('/api/mcp');
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain(t.empty);
  });

  it('has a skeleton, a retry after a failed load and a failed disconnect under the list', () => {
    expect(render({ status: 'loading' })).toContain('class="skeleton ');
    const failed = render({ status: 'error' });
    expect(failed).toContain(t.loadError);
    expect(failed).toContain(messages.common.retry);
    expect(render({ error: t.saveError })).toContain(t.saveError);
  });

  it('has its place in the page skeleton', () => {
    const alone = render({ status: 'loading' });
    expect(page(<SettingsSkeleton />)).toContain(alone);
  });
});

describe('ConnectedAppsSection', () => {
  it('is only for a member with the AI assistant in some club', () => {
    mocks.useClub.mockReturnValue({ memberships: [{ role: 'admin', featureAccess: null }, { role: 'viewer', featureAccess: ['reports'] }] });
    expect(page(<ConnectedAppsSection />)).toBe('');
    for (const membership of [{ role: 'owner', featureAccess: null }, { role: 'viewer', featureAccess: ['assistant'] }]) {
      mocks.useClub.mockReturnValue({ memberships: [{ role: 'admin', featureAccess: null }, membership] });
      expect(page(<ConnectedAppsSection />)).not.toBe('');
    }
  });
});
