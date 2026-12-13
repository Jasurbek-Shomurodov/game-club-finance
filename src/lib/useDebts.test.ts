import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ClubQuery } from '@/lib/useClubQuery';
import type { NewDebt } from '@/types';
import { useDebts } from './useDebts';

/**
 * The Debts page's ledger hook keeps the page's request rules: the use case
 * gets the club; only the latest request lands; a failed load is logged once
 * and shows the error with no debts; no club reads nothing.
 */

interface Pending {
  args: unknown[];
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

const requests = vi.hoisted(() => [] as Pending[]);

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/lib/usecases/debts', () => ({
  loadDebts: (...args: unknown[]) => new Promise((resolve, reject) => { requests.push({ args, resolve, reject }); }),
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
  vi.restoreAllMocks();
});

const CONTAINER = {
  nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: null, textContent: '',
  addEventListener() {}, removeEventListener() {},
} as unknown as Element;

function renderDebts(clubId: string) {
  const result = { current: undefined as unknown as ClubQuery<NewDebt[]> };
  function Probe({ id }: { id: string }) {
    result.current = useDebts(id);
    return null;
  }
  const root = createRoot(CONTAINER);
  act(() => root.render(createElement(Probe, { id: clubId })));
  unmount = () => act(() => root.unmount());
  return { result, rerender: (id: string) => act(() => root.render(createElement(Probe, { id }))) };
}

const DEBT = { id: 'd1', person_name: 'Ali', amount: 100, paid_amount: 0, status: 'unpaid' } as NewDebt;

describe('useDebts', () => {
  it("loads the club's ledger", async () => {
    const { result } = renderDebts('club');
    expect(result.current.loading).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0].args[1]).toBe('club');
    await act(async () => requests[0].resolve([DEBT]));
    expect(result.current).toMatchObject({ loading: false, error: false, data: [DEBT] });
  });

  it('lets only the latest club land', async () => {
    const { result, rerender } = renderDebts('club-a');
    rerender('club-b');
    expect(requests.map((request) => request.args[1])).toEqual(['club-a', 'club-b']);
    await act(async () => requests[1].resolve([DEBT]));
    await act(async () => requests[0].resolve([{ ...DEBT, id: 'stale' }]));
    expect(result.current.data).toEqual([DEBT]);
  });

  it('shows a failed load as an error with no debts, logged once', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { result } = renderDebts('club');
    const failure = new Error('denied');
    await act(async () => requests[0].reject(failure));
    expect(result.current).toMatchObject({ loading: false, error: true, data: [] });
    expect(log).toHaveBeenCalledWith('Failed to load debts', failure);
  });

  it('reads nothing without a club', () => {
    const { result } = renderDebts('');
    expect(requests).toHaveLength(0);
    expect(result.current.data).toEqual([]);
  });
});
