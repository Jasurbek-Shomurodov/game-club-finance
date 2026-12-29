import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { DISCONNECT_TIMEOUT_MS, useSignOut } from './useSignOut';

/** Signing out: the connected AI apps first (best effort), then the session, then /login, whatever fails. */

const mocks = vi.hoisted(() => ({ calls: [] as string[], rpc: vi.fn(), signOut: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    rpc: (name: string) => { mocks.calls.push(name); return mocks.rpc(); },
    auth: { signOut: (...args: unknown[]) => { mocks.calls.push('signOut'); return mocks.signOut(...args); } },
  }),
}));

const CONTAINER = {
  nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: null, textContent: '',
  addEventListener() {}, removeEventListener() {},
} as unknown as Element;
const EVERYTHING = ['disconnect_my_agents', 'signOut', '/login'];

let hook: { current: ReturnType<typeof useSignOut> };
let unmount = () => {};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined, location: { replace: (path: string) => { mocks.calls.push(path); } } });
});
afterAll(() => { vi.unstubAllGlobals(); });
beforeEach(() => {
  vi.useFakeTimers();
  mocks.calls.length = 0;
  mocks.rpc.mockReset().mockResolvedValue({ error: null });
  mocks.signOut.mockReset().mockResolvedValue({ error: null });
  const probe = {} as typeof hook;
  function Probe() {
    Object.assign(probe, { current: useSignOut() });
    return null;
  }
  const root = createRoot(CONTAINER);
  act(() => root.render(createElement(Probe)));
  hook = probe;
  unmount = () => act(() => root.unmount());
});
afterEach(() => {
  unmount();
  vi.useRealTimers();
});

const signOut = () => act(async () => { await hook.current.signOut(); });

it('disconnects the AI apps while still signed in, then signs out everywhere and leaves', async () => {
  await signOut();
  expect(mocks.calls).toEqual(EVERYTHING);
  expect(mocks.signOut).toHaveBeenCalledWith();
  expect(vi.getTimerCount()).toBe(0);
});

it('signs out all the same when the apps cannot be disconnected, for example before migration 254', async () => {
  mocks.rpc.mockResolvedValue({ error: { code: 'PGRST202', message: 'Could not find the function' } });
  await signOut();
  expect(mocks.calls).toEqual(EVERYTHING);
});

it('signs out all the same when the network fails', async () => {
  mocks.rpc.mockRejectedValue(new Error('offline'));
  mocks.signOut.mockRejectedValue(new Error('offline'));
  await signOut();
  expect(mocks.calls).toEqual(EVERYTHING);
});

it('waits two seconds at most for a slow answer, and a second tap starts nothing', async () => {
  mocks.rpc.mockReturnValue(new Promise(() => {}));
  await act(async () => { void hook.current.signOut(); });
  expect(hook.current.signingOut).toBe(true);
  await act(async () => { void hook.current.signOut(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(DISCONNECT_TIMEOUT_MS - 1); });
  expect(mocks.calls).toEqual(['disconnect_my_agents']);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(mocks.calls).toEqual(EVERYTHING);
});
