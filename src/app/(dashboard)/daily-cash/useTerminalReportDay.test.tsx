import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { useTerminalReportDay } from './useTerminalReportDay';

interface Read { args: Record<string, unknown>; resolve: (answer: unknown) => void }
const mocks = vi.hoisted(() => ({ reads: [] as Read[] }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ rpc: (name: string, args: Record<string, unknown>) => new Promise((resolve) => { mocks.reads.push({ args: { name, ...args }, resolve }); }) }),
}));

// The probe renders nothing, so React DOM needs only a bare container and the few globals it reads.
const CONTAINER = {
  nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: null, textContent: '',
  addEventListener() {}, removeEventListener() {},
} as unknown as Element;
const listeners = new Set<() => void>();
let unmount = () => {};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined });
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  });
});
afterAll(() => { vi.unstubAllGlobals(); });
afterEach(() => {
  unmount();
  vi.useRealTimers();
  mocks.reads.length = 0;
});

function open(clubId: string | null) {
  const probe = {} as { current: ReturnType<typeof useTerminalReportDay> };
  function Probe({ club, day }: { club: string | null; day: string }) {
    Object.assign(probe, { current: useTerminalReportDay(club, day) });
    return null;
  }
  const root = createRoot(CONTAINER);
  const show = (day: string, club = clubId) => act(() => root.render(<Probe club={club} day={day} />));
  show('2026-12-31');
  unmount = () => act(() => root.unmount());
  return { show, state: () => ({ day: probe.current.day, unread: probe.current.unread }) };
}
const settle = (work: () => void) => act(async () => { work(); });
const DAY = { on: true, amount: 900, photos: 1 };

it('asks the club\'s day, again when the page is looked at, and shows no other day\'s answer', async () => {
  const { show, state } = open('club');
  expect(mocks.reads[0].args).toEqual({ name: 'get_terminal_report_day', p_club_id: 'club', p_date: '2026-12-31' });
  await settle(() => mocks.reads[0].resolve({ data: DAY, error: null }));
  expect(state()).toEqual({ day: DAY, unread: false });
  await settle(() => listeners.forEach((listener) => listener()));
  await settle(() => mocks.reads[1].resolve({ data: { on: true, amount: null, photos: 0 }, error: null }));
  expect(state()).toEqual({ day: { on: true, amount: null, photos: 0 }, unread: false });
  show('2026-12-30');
  expect(state()).toEqual({ day: null, unread: false });
});

it('says that it could not be read after an error, and after a read that hangs', async () => {
  vi.useFakeTimers();
  const { show, state } = open('club');
  await settle(() => mocks.reads[0].resolve({ data: null, error: { code: '42501' } }));
  expect(state()).toEqual({ day: null, unread: true });
  show('2026-12-30');
  await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
  expect(state()).toEqual({ day: null, unread: true });
});

it('asks nothing for a club that is off', () => {
  expect(open(null).state()).toEqual({ day: null, unread: false });
  expect([mocks.reads.length, listeners.size]).toEqual([0, 0]);
});
