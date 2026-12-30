import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { ConnectedApp, ConnectedAppsResult } from '@/lib/supabase/connectedApps';
import messages from '@/messages/en.json';
import type { ConnectedAppsCardProps } from './ConnectedAppsCard';

/**
 * Disconnect: the app leaves the list once Auth has ended it, whatever the reload after it does.
 * The purchase switch: on only after a yes, off at once.
 */

const mocks = vi.hoisted(() => ({
  card: { current: null as unknown },
  fetch: vi.fn(),
  disconnect: vi.fn(),
  setPurchases: vi.fn(),
  memberships: { current: [] as unknown[] },
  confirm: vi.fn(),
  showToast: vi.fn(),
}));
vi.mock('@/components/layout/DashboardShell', () => ({ useClub: () => ({ memberships: mocks.memberships.current }) }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/lib/supabase/connectedApps', () => ({ fetchConnectedApps: mocks.fetch, disconnectApp: mocks.disconnect, setAppPurchases: mocks.setPurchases }));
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
const CLAUDE: ConnectedApp = { id: 'claude', name: 'Claude', connectedAt: '2026-12-29T10:00:00Z', purchases: false };
const CHATGPT: ConnectedApp = { id: 'chatgpt', name: 'ChatGPT', connectedAt: '2026-12-28T10:00:00Z', purchases: true };
const list = (...apps: ConnectedApp[]): ConnectedAppsResult => ({ available: true, apps });

const card = () => mocks.card.current as ConnectedAppsCardProps;
const names = () => card().apps.map((app) => app.name);
const disconnect = (app: ConnectedApp) => act(async () => { card().onDisconnect(app); });
const turn = (app: ConnectedApp, allowed: boolean) => act(async () => { card().onSwitchPurchases(app, allowed); });
const recording = () => card().apps.map((app) => app.purchases);
let unmount = () => {};
async function mount() {
  const root = createRoot(CONTAINER);
  await act(async () => root.render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC"><ConnectedAppsSection /></NextIntlClientProvider>,
  ));
  unmount = () => act(() => root.unmount());
}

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
  mocks.setPurchases.mockReset().mockResolvedValue(undefined);
  mocks.memberships.current = [{ role: 'owner', featureAccess: null }];
  await mount();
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

it('lets an app record purchases after a yes, shown at once without reading the list again', async () => {
  await turn(CLAUDE, true);
  expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Let Claude record bar purchases?', description: t.purchasesDescription, confirmLabel: t.purchasesConfirm }));
  expect(mocks.setPurchases).toHaveBeenCalledExactlyOnceWith({}, 'claude', true);
  expect(recording()).toEqual([true, true]);
  expect(card()).toMatchObject({ status: 'ready', error: '', switching: null });
  expect(mocks.showToast).toHaveBeenCalledWith(t.purchasesOn);
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
});

it('turns nothing on without a yes', async () => {
  mocks.confirm.mockResolvedValueOnce(false);
  await turn(CLAUDE, true);
  expect(mocks.setPurchases).not.toHaveBeenCalled();
  expect(recording()).toEqual([false, true]);
});

it('turns it off without asking, busy until it is saved', async () => {
  let saved = () => {};
  mocks.setPurchases.mockReturnValueOnce(new Promise<void>((resolve) => { saved = resolve; }));
  await turn(CHATGPT, false);
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(card()).toMatchObject({ switching: 'chatgpt' });
  expect(recording()).toEqual([false, true]);
  await act(async () => saved());
  expect(card()).toMatchObject({ switching: null });
  expect(recording()).toEqual([false, false]);
  expect(mocks.showToast).toHaveBeenCalledWith(t.purchasesOff);
});

it('keeps the switch as it was and shows the error when the change could not be saved', async () => {
  mocks.setPurchases.mockRejectedValueOnce(new Error('down'));
  await turn(CHATGPT, false);
  expect(recording()).toEqual([false, true]);
  expect(card()).toMatchObject({ error: t.purchasesSaveError, switching: null });
  expect(mocks.showToast).not.toHaveBeenCalled();
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
});

it('offers the switch only to who can record purchases in a club an app reaches', async () => {
  const shown = async (...memberships: unknown[]) => {
    await unmount();
    mocks.memberships.current = memberships;
    mocks.fetch.mockResolvedValueOnce(list(CLAUDE));
    await mount();
    return card().canAllowPurchases;
  };
  expect(card().canAllowPurchases).toBe(true);
  const both = { role: 'admin', featureAccess: ['assistant', 'stock_purchase'] };
  const assistant = { role: 'admin', featureAccess: ['assistant'] };
  expect(await shown(assistant, both)).toBe(true);
  expect(await shown(assistant)).toBe(false);
  expect(await shown({ ...both, role: 'viewer' })).toBe(false);
  // Purchases in a club without the assistant are out of an app's reach.
  expect(await shown(assistant, { role: 'admin', featureAccess: ['stock_purchase'] })).toBe(false);
});
