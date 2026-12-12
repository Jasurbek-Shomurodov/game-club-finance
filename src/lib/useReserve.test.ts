import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildReserveView } from '@/lib/calculations/reserveView';
import { EMPTY_RESERVE_LEDGERS, type ReserveLedgers } from '@/lib/repositories/reserve';
import { useReserve, type ReserveQuery, type UseReserveParams } from './useReserve';

/**
 * The reserve hook keeps the pages' request rules: the use case gets the club,
 * the business date, the read rule and `isCurrent`; only the latest request
 * lands; no club reads nothing; another day re-derives the figures from the
 * ledgers already read, without reading again (the Dashboard's month picker).
 */

interface Pending {
  args: unknown[];
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

const requests = vi.hoisted(() => [] as Pending[]);

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/lib/usecases/reserve', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/usecases/reserve')>(),
  loadReserve: (...args: unknown[]) => new Promise((resolve, reject) => { requests.push({ args, resolve, reject }); }),
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined });
});

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
  requests.length = 0;
});

const CONTAINER = {
  nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: null, textContent: '',
  addEventListener() {}, removeEventListener() {},
} as unknown as Element;

type Props = { clubId: string } & UseReserveParams;

function renderReserve(props: Props) {
  const result = { current: undefined as unknown as ReserveQuery };
  function Probe({ clubId, ...params }: Props) {
    result.current = useReserve(clubId, params);
    return null;
  }
  const root = createRoot(CONTAINER);
  act(() => root.render(createElement(Probe, props)));
  unmount = () => act(() => root.unmount());
  return { result, rerender: (next: Props) => act(() => root.render(createElement(Probe, next))) };
}

const LEDGERS: ReserveLedgers = {
  ...EMPTY_RESERVE_LEDGERS,
  reserveSupported: true,
  reserveEntries: [
    { id: 'r1', club_id: 'club', kind: 'deposit', period_month: '2026-11-01', source: 'game_club', payment_method: 'cash', amount: 400_000, comment: null, collection_date: null, entry_date: '2026-11-05', created_by: 'u', created_at: '2026-11-05T09:00:00Z' },
    { id: 'r2', club_id: 'club', kind: 'deposit', period_month: '2026-12-01', source: 'bar', payment_method: null, amount: 50_000, comment: null, collection_date: null, entry_date: '2026-12-02', created_by: 'u', created_at: '2026-12-02T09:00:00Z' },
  ],
};

describe('useReserve', () => {
  it('loads the club through the business date, with the read rule and isCurrent', async () => {
    const { result } = renderReserve({ clubId: 'club', throughDate: '2026-12-13', asOf: '2026-12-13', strict: true });
    expect(result.current.loading).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0].args.slice(1, 3)).toEqual(['club', { throughDate: '2026-12-13', asOf: '2026-12-13' }]);
    expect(requests[0].args[3]).toMatchObject({ strict: true, isCurrent: expect.any(Function) });
    await act(async () => requests[0].resolve(buildReserveView(LEDGERS, { asOf: '2026-12-13' })));
    expect(result.current.loading).toBe(false);
    expect(result.current.reserve.on.sums).toBe(450_000);
  });

  it('another day re-derives from the ledgers already read, without reading again', async () => {
    const { result, rerender } = renderReserve({ clubId: 'club', throughDate: '2026-12-13', asOf: '2026-12-13' });
    await act(async () => requests[0].resolve(buildReserveView(LEDGERS, { asOf: '2026-12-13' })));
    rerender({ clubId: 'club', throughDate: '2026-12-13', asOf: '2026-11-30' });
    expect(requests).toHaveLength(1);
    expect(result.current.reserve).toStrictEqual(buildReserveView(LEDGERS, { asOf: '2026-11-30' }));
    expect(result.current.reserve.on.sums).toBe(400_000);
  });

  it('only the latest club lands', async () => {
    const { result, rerender } = renderReserve({ clubId: 'a', throughDate: '2026-12-13', asOf: '2026-12-13' });
    rerender({ clubId: 'b', throughDate: '2026-12-13', asOf: '2026-12-13' });
    expect(requests.map((request) => request.args[1])).toEqual(['a', 'b']);
    await act(async () => requests[1].resolve(buildReserveView(LEDGERS, { asOf: '2026-12-13' })));
    await act(async () => requests[0].resolve(buildReserveView(EMPTY_RESERVE_LEDGERS, { asOf: '2026-12-13' })));
    expect(result.current.reserve.supported).toBe(true);
    expect((requests[0].args[3] as { isCurrent: () => boolean }).isCurrent()).toBe(false);
  });

  it('a failed load is an error with no figures', async () => {
    const { result } = renderReserve({ clubId: 'club', throughDate: '2026-12-13', asOf: '2026-12-13', strict: true });
    await act(async () => requests[0].reject(new Error('purchases unavailable')));
    expect(result.current.error).toBe(true);
    expect(result.current.reserve.supported).toBe(false);
  });

  it('reads nothing without a club, and nothing while disabled', async () => {
    const noClub = renderReserve({ clubId: '', throughDate: '2026-12-13', asOf: '2026-12-13' });
    await act(async () => { await Promise.resolve(); });
    expect(requests).toHaveLength(0);
    expect(noClub.result.current.reserve.supported).toBe(false);
    expect(noClub.result.current.loading).toBe(false);
    unmount?.();

    const disabled = renderReserve({ clubId: 'club', throughDate: '2026-12-13', asOf: '2026-12-13', enabled: false });
    await act(async () => { await Promise.resolve(); });
    expect(requests).toHaveLength(0);
    expect(disabled.result.current.loading).toBe(false);
  });
});
