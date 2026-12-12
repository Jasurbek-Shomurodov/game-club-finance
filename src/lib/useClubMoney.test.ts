import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { MonthlyReport } from '@/lib/calculations/monthlyReport';
import type { ClubQuery } from '@/lib/useClubQuery';
import type { ClubDailyReport } from '@/lib/usecases/clubMoney';
import { useDailyReport, useMonthlyReport } from './useClubMoney';

/**
 * The report pages' hooks keep the page's request rules: the use case gets
 * the club, the period and `isCurrent`; only the latest request lands; no
 * club reads nothing.
 */

interface Pending {
  args: unknown[];
  resolve: (value: unknown) => void;
}

const requests = vi.hoisted(() => ({ day: [] as Pending[], month: [] as Pending[] }));

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/lib/usecases/clubMoney', () => {
  const pending = (list: Pending[]) => (...args: unknown[]) => new Promise((resolve) => { list.push({ args, resolve }); });
  return {
    EMPTY_DAILY_REPORT: { empty: 'day' },
    EMPTY_MONTHLY_REPORT: { empty: 'month' },
    loadDailyReport: pending(requests.day),
    loadMonthlyReport: pending(requests.month),
  };
});

// The repo has no DOM test environment; the probe renders nothing, so React DOM
// needs only a bare container and the two window fields its commit phase reads.
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined });
});

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
  requests.day.length = 0;
  requests.month.length = 0;
});

const CONTAINER = {
  nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: null, textContent: '',
  addEventListener() {}, removeEventListener() {},
} as unknown as Element;

function renderDailyReport(props: { clubId: string; date: string }) {
  const result = { current: undefined as unknown as ClubQuery<ClubDailyReport> };
  function Probe({ clubId, date }: { clubId: string; date: string }) {
    result.current = useDailyReport(clubId, date);
    return null;
  }
  const root = createRoot(CONTAINER);
  act(() => root.render(createElement(Probe, props)));
  unmount = () => act(() => root.unmount());
  return { result, rerender: (next: { clubId: string; date: string }) => act(() => root.render(createElement(Probe, next))) };
}

function renderMonthlyReport(props: { clubId: string; month: string }) {
  const result = { current: undefined as unknown as ClubQuery<MonthlyReport> };
  function Probe({ clubId, month }: { clubId: string; month: string }) {
    result.current = useMonthlyReport(clubId, month);
    return null;
  }
  const root = createRoot(CONTAINER);
  act(() => root.render(createElement(Probe, props)));
  unmount = () => act(() => root.unmount());
  return { result };
}

describe('useDailyReport', () => {
  it('loads the club and date through the use case', async () => {
    const { result } = renderDailyReport({ clubId: 'club', date: '2026-11-20' });
    expect(result.current.loading).toBe(true);
    expect(requests.day).toHaveLength(1);
    expect(requests.day[0].args.slice(1, 3)).toEqual(['club', '2026-11-20']);
    expect(typeof (requests.day[0].args[3] as { isCurrent: unknown }).isCurrent).toBe('function');
    await act(async () => requests.day[0].resolve({ report: 'nov-20' }));
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toEqual({ report: 'nov-20' });
  });

  it('only the latest date lands', async () => {
    const { result, rerender } = renderDailyReport({ clubId: 'club', date: '2026-11-20' });
    rerender({ clubId: 'club', date: '2026-11-21' });
    expect(requests.day.map((request) => request.args[2])).toEqual(['2026-11-20', '2026-11-21']);
    await act(async () => requests.day[1].resolve({ report: 'nov-21' }));
    await act(async () => requests.day[0].resolve({ report: 'nov-20' }));
    expect(result.current.data).toEqual({ report: 'nov-21' });
    expect((requests.day[0].args[3] as { isCurrent: () => boolean }).isCurrent()).toBe(false);
  });

  it('reads nothing without a club', async () => {
    const { result } = renderDailyReport({ clubId: '', date: '2026-11-20' });
    await act(async () => { await Promise.resolve(); });
    expect(requests.day).toHaveLength(0);
    expect(result.current.data).toEqual({ empty: 'day' });
    expect(result.current.loading).toBe(false);
  });
});

describe('useMonthlyReport', () => {
  it("loads the month's whole range through the use case", async () => {
    const { result } = renderMonthlyReport({ clubId: 'club', month: '2026-02' });
    expect(requests.month[0].args.slice(1, 3)).toEqual(['club', { from: '2026-02-01', to: '2026-02-28' }]);
    await act(async () => requests.month[0].resolve({ report: 'feb' }));
    expect(result.current.data).toEqual({ report: 'feb' });
  });

  it('reads nothing without a club', async () => {
    const { result } = renderMonthlyReport({ clubId: '', month: '2026-02' });
    await act(async () => { await Promise.resolve(); });
    expect(requests.month).toHaveLength(0);
    expect(result.current.data).toEqual({ empty: 'month' });
  });
});
