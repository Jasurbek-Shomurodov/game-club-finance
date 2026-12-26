import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { useOnlinePaymentsDay, type OnlinePaymentsDayState } from './useOnlinePaymentsDay';

interface Read { date: string; resolve: (day: unknown) => void; reject: (error: Error) => void }
const mocks = vi.hoisted(() => ({ reads: [] as Read[] }));
vi.mock('@/lib/dailyCashApi', () => ({
  requestOnlinePaymentsDay: (_clubId: string, date: string) => new Promise((resolve, reject) => { mocks.reads.push({ date, resolve, reject }); }),
}));

// The probe renders nothing, so React DOM needs only a bare container and the few globals it reads.
const CONTAINER = {
  nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: null, textContent: '',
  addEventListener() {}, removeEventListener() {},
} as unknown as Element;
const listeners = new Map<string, () => void>();
let unmount = () => {};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined });
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
    removeEventListener: () => {},
  });
});
afterAll(() => { vi.unstubAllGlobals(); });
afterEach(() => {
  unmount();
  mocks.reads.length = 0;
});

function open(date: string) {
  let state!: OnlinePaymentsDayState;
  function Probe({ day }: { day: string }) {
    const current = useOnlinePaymentsDay('club', day);
    // Reported out of the render for the test to read.
    Object.assign(probe, { current });
    return null;
  }
  const probe = {} as { current: OnlinePaymentsDayState };
  const root = createRoot(CONTAINER);
  const show = (day: string) => act(() => root.render(<Probe day={day} />));
  show(date);
  unmount = () => act(() => root.unmount());
  return { show, state: () => { state = probe.current; return { unread: state.unread, error: state.error, refreshing: state.refreshing, day: state.day?.date ?? null }; } };
}
const settle = (work: () => void) => act(async () => { work(); });
const lookAgain = () => settle(() => listeners.get('visibilitychange')!());

it('a day that could not be read stays unread through every new try, until one succeeds', async () => {
  const { show, state } = open('2026-12-27');
  // Not known yet is not a failure.
  expect(state()).toMatchObject({ unread: false, day: null });
  await settle(() => mocks.reads[0].reject(new Error('down')));
  expect(state()).toMatchObject({ unread: true, error: true });
  // The page is looked at again: the read runs, or hangs, and the failure is still what is known.
  await lookAgain();
  expect(state()).toEqual({ unread: true, error: false, refreshing: true, day: null });
  await settle(() => mocks.reads[1].reject(new Error('down')));
  await lookAgain();
  await settle(() => mocks.reads[2].resolve({ date: '2026-12-27', use: 'linked' }));
  expect(state()).toEqual({ unread: false, error: false, refreshing: false, day: '2026-12-27' });

  // With an answer a new try keeps it, a failed one marks it, and another day starts clean.
  await lookAgain();
  expect(state()).toMatchObject({ unread: false, day: '2026-12-27' });
  await settle(() => mocks.reads[3].reject(new Error('down')));
  expect(state()).toMatchObject({ unread: true, day: '2026-12-27' });
  show('2026-12-26');
  expect(state()).toMatchObject({ unread: false, day: null });
});
