import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { ConnectedApp, ConnectedAppsResult } from '@/lib/supabase/connectedApps';
import messages from '@/messages/en.json';
import type { ConnectedAppsCardProps } from './ConnectedAppsCard';

/** Disconnect: the app leaves the list once Auth has ended it, whatever the reload after it does. */

const mocks = vi.hoisted(() => ({
  card: { current: null as unknown },
  fetch: vi.fn(),
  disconnect: vi.fn(),
  confirm: vi.fn(),
  showToast: vi.fn(),
}));
vi.mock('@/components/layout/DashboardShell', () => ({ useClub: () => ({ memberships: [{ role: 'owner', featureAccess: null }] }) }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/lib/supabase/connectedApps', () => ({ fetchConnectedApps: mocks.fetch, disconnectApp: mocks.disconnect }));
vi.mock('@/components/PresentationFoundation', () => ({
  useConfirm: () => ({ confirm: mocks.confirm, confirmDialog: null }),
  useToast: () => ({ showToast: mocks.showToast, toastElement: null }),
}));
// The card's own props are what is checked: the repo has no DOM test environment to press its buttons in.
vi.mock('./ConnectedAppsCard', () => ({ ConnectedAppsCard: (props: unknown) => { mocks.card.current = props; return null; } }));
import { ConnectedAppsSection } from './ConnectedAppsSection';

const t = messages.settings.connectedApps;
const CONTAINER = {
  nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: null, textContent: '',
  addEventListener() {}, removeEventListener() {},
} as unknown as Element;
const CLAUDE: ConnectedApp = { id: 'claude', name: 'Claude', connectedAt: '2026-12-29T10:00:00Z' };
const CHATGPT: ConnectedApp = { id: 'chatgpt', name: 'ChatGPT', connectedAt: '2026-12-28T10:00:00Z' };
const list = (...apps: ConnectedApp[]): ConnectedAppsResult => ({ available: true, apps });

const card = () => mocks.card.current as ConnectedAppsCardProps;
const names = () => card().apps.map((app) => app.name);
const disconnect = (app: ConnectedApp) => act(async () => { card().onDisconnect(app); });
let unmount = () => {};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined, location: { origin: 'https://admin.example.test' } });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterAll(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
beforeEach(async () => {
  mocks.fetch.mockReset().mockResolvedValueOnce(list(CLAUDE, CHATGPT));
  mocks.disconnect.mockReset().mockResolvedValue(undefined);
  mocks.confirm.mockReset().mockResolvedValue(true);
  mocks.showToast.mockReset();
  const root = createRoot(CONTAINER);
  await act(async () => root.render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC"><ConnectedAppsSection /></NextIntlClientProvider>,
  ));
  unmount = () => act(() => root.unmount());
  expect(names()).toEqual(['Claude', 'ChatGPT']);
});
afterEach(() => unmount());

it('takes the app off the list at once, before the reload answers', async () => {
  mocks.fetch.mockReturnValueOnce(new Promise(() => {}));
  await disconnect(CLAUDE);
  expect(mocks.disconnect).toHaveBeenCalledWith({}, 'claude');
  expect(names()).toEqual(['ChatGPT']);
  expect(card()).toMatchObject({ status: 'ready', error: '', disconnecting: null });
  expect(mocks.showToast).toHaveBeenCalledWith(t.disconnected);
});

it('does not call it a failed disconnect when the reload fails', async () => {
  mocks.fetch.mockRejectedValueOnce(new Error('down'));
  await disconnect(CLAUDE);
  expect(names()).toEqual(['ChatGPT']);
  expect(card()).toMatchObject({ status: 'ready', error: '' });
});

it('keeps the app off when the reload still names it, and shows it again once it is connected again', async () => {
  mocks.fetch.mockResolvedValueOnce(list(CLAUDE, CHATGPT));
  await disconnect(CLAUDE);
  expect(names()).toEqual(['ChatGPT']);
  mocks.fetch.mockResolvedValueOnce(list({ ...CLAUDE, connectedAt: '2026-12-30T10:00:00Z' }, CHATGPT));
  await act(async () => { card().onRetry(); });
  expect(names()).toEqual(['Claude', 'ChatGPT']);
});

it('keeps the app and shows the error when it could not be disconnected', async () => {
  mocks.disconnect.mockRejectedValueOnce(new Error('down'));
  await disconnect(CLAUDE);
  expect(names()).toEqual(['Claude', 'ChatGPT']);
  expect(card()).toMatchObject({ error: t.saveError, disconnecting: null });
  expect(mocks.showToast).not.toHaveBeenCalled();
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
});

it('does nothing without a yes', async () => {
  mocks.confirm.mockResolvedValueOnce(false);
  await disconnect(CLAUDE);
  expect(mocks.disconnect).not.toHaveBeenCalled();
  expect(names()).toEqual(['Claude', 'ChatGPT']);
});
