import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { EMPTY_OWNER_MONEY, type OwnerMoneyData } from '@/lib/usecases/ownerProfit';
import { useOwnerProfit, type OwnerProfitQuery } from './useOwnerProfit';

/**
 * The owner profit hook keeps Owner Profit's request rules: the use case gets
 * the club, the business today and `isCurrent`; only the latest request lands;
 * a failed load is an error with no figures; no club reads nothing; `loadKey`
 * changes exactly with the club or the business today (the page's staleness
 * check for mutations and confirm dialogs).
 */

interface Pending {
  args: unknown[];
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

const requests = vi.hoisted(() => [] as Pending[]);

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/lib/usecases/ownerProfit', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/usecases/ownerProfit')>(),
  loadOwnerProfit: (...args: unknown[]) => new Promise((resolve, reject) => { requests.push({ args, resolve, reject }); }),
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

type Props = { clubId: string; businessToday: string; tick?: number };

function renderOwnerProfit(props: Props) {
  const result = { current: undefined as unknown as OwnerProfitQuery };
  function Probe({ clubId, businessToday }: Props) {
    result.current = useOwnerProfit(clubId, businessToday);
    return null;
  }
  const root = createRoot(CONTAINER);
  act(() => root.render(createElement(Probe, props)));
  unmount = () => act(() => root.unmount());
  return { result, rerender: (next: Props) => act(() => root.render(createElement(Probe, next))) };
}

const DATA: OwnerMoneyData = { ...EMPTY_OWNER_MONEY, carryoversSupported: true, methodsSupported: true };

describe('useOwnerProfit', () => {
  it('loads the club through the business today, with isCurrent', async () => {
    const { result } = renderOwnerProfit({ clubId: 'club', businessToday: '2026-12-13' });
    expect(result.current.loading).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0].args.slice(1, 3)).toEqual(['club', { businessToday: '2026-12-13' }]);
    expect(requests[0].args[3]).toMatchObject({ isCurrent: expect.any(Function) });
    await act(async () => requests[0].resolve(DATA));
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toBe(DATA);
  });

  it('only the latest club lands, and loadKey follows the club and the day only', async () => {
    const { result, rerender } = renderOwnerProfit({ clubId: 'a', businessToday: '2026-12-13' });
    const first = result.current.loadKey;
    rerender({ clubId: 'a', businessToday: '2026-12-13', tick: 1 });
    expect(result.current.loadKey).toBe(first);
    expect(requests).toHaveLength(1);
    rerender({ clubId: 'b', businessToday: '2026-12-13' });
    expect(result.current.loadKey).not.toBe(first);
    const second = result.current.loadKey;
    rerender({ clubId: 'b', businessToday: '2026-12-14' });
    expect(result.current.loadKey).not.toBe(second);
    expect(requests.map((request) => request.args[1])).toEqual(['a', 'b', 'b']);
    await act(async () => requests[2].resolve(DATA));
    await act(async () => requests[0].resolve(EMPTY_OWNER_MONEY));
    expect(result.current.data).toBe(DATA);
    expect((requests[0].args[3] as { isCurrent: () => boolean }).isCurrent()).toBe(false);
  });

  it('a failed load is an error with no figures', async () => {
    const { result } = renderOwnerProfit({ clubId: 'club', businessToday: '2026-12-13' });
    await act(async () => requests[0].reject(new Error('snapshot denied')));
    expect(result.current.error).toBe(true);
    expect(result.current.data).toBe(EMPTY_OWNER_MONEY);
  });

  it('reads nothing without a club', async () => {
    const { result } = renderOwnerProfit({ clubId: '', businessToday: '2026-12-13' });
    await act(async () => { await Promise.resolve(); });
    expect(requests).toHaveLength(0);
    expect(result.current.data).toBe(EMPTY_OWNER_MONEY);
    expect(result.current.loading).toBe(false);
  });
});
