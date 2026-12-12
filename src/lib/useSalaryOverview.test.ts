import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SalaryEntry, SalaryEmployee, SalaryRate } from '@/lib/calculations/salaries';
import { buildSalaryOverview, EMPTY_SALARY_LEDGER, withSalaryEntries, type SalaryLedger, type SalaryOverview, type SalaryOverviewParams } from '@/lib/calculations/salaryOverview';
import { useSalaryOverview, type SalaryOverviewQuery } from './useSalaryOverview';

/**
 * The hook's request ordering (SAL-R30): a newer full load wins over an
 * entries-only re-read, a superseded full load never lands, and a business-day
 * rollover re-derives the loaded rows without a load.
 */

interface Pending<T> {
  args: unknown[];
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}
type EntryChanges = { entries: SalaryEntry[]; deleterNames: Record<string, string> };

const requests = vi.hoisted(() => ({
  full: [] as Pending<unknown>[],
  entries: [] as Pending<unknown>[],
}));

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/lib/usecases/salaries', () => {
  const pending = (list: Pending<unknown>[]) => (...args: unknown[]) => new Promise((resolve, reject) => { list.push({ args, resolve, reject }); });
  return { loadSalaryOverview: pending(requests.full), loadSalaryEntryChanges: pending(requests.entries) };
});

const employee: SalaryEmployee = { id: 'ali', club_id: 'club', name: 'Ali', job_title: 'Admin', joined_on: '2026-11-01' };
const rate: SalaryRate = {
  id: 'r-ali', employee_id: 'ali', effective_date: '2026-11-01', salary_type: 'daily', amount: 100_000, kpi_percent: 0,
  kpi_basis: 'overall_profit', kpi_game_club: true, kpi_bar: true, active: true,
};
const payment = (id: string, amount: number): SalaryEntry => ({
  id, employee_id: 'ali', date: '2026-11-10', kind: 'payment', amount, comment: '', payment_method: 'cash', payment_source: 'game_club', created_at: '2026-11-10T10:00:00Z',
});
const ledger = (entries: SalaryEntry[]): SalaryLedger => ({ ...EMPTY_SALARY_LEDGER, employees: [employee], rates: [rate], entries });
const FIRST = ledger([]);
const RELOADED = ledger([payment('p-reloaded', 300_000)]);
const CHANGES: EntryChanges = { entries: [payment('p-recorded', 500_000)], deleterNames: {} };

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
  requests.full.length = 0;
  requests.entries.length = 0;
});

function renderSalaryOverview(throughDate: string) {
  const result = { current: undefined as unknown as SalaryOverviewQuery };
  function Probe(props: { throughDate: string }) {
    result.current = useSalaryOverview('club', props);
    return null;
  }
  const container = {
    nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: null, textContent: '',
    addEventListener() {}, removeEventListener() {},
  } as unknown as Element;
  const root = createRoot(container);
  act(() => root.render(createElement(Probe, { throughDate })));
  unmount = () => act(() => root.unmount());
  return {
    result,
    rerender: (next: string) => act(() => root.render(createElement(Probe, { throughDate: next }))),
  };
}

/** Lands a full load with the overview the real use case would build from `data`. */
async function landFull(index: number, data: SalaryLedger) {
  const request = requests.full[index];
  const params = request.args[2] as SalaryOverviewParams;
  await act(async () => request.resolve(buildSalaryOverview(data, params)));
}

async function settle<T>(promise: Promise<T>) {
  await act(async () => { await promise; });
}

const entryIds = (overview: SalaryOverview) => overview.ledger.entries.map((entry) => entry.id);

describe('useSalaryOverview', () => {
  it('loads the overview for the business date', async () => {
    const { result } = renderSalaryOverview('2026-11-20');
    expect(result.current.loading).toBe(true);
    expect(requests.full).toHaveLength(1);
    expect(requests.full[0].args.slice(1, 3)).toEqual(['club', { throughDate: '2026-11-20', employeeId: undefined }]);
    await landFull(0, FIRST);
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBe(false);
    expect(result.current.overview).toEqual(buildSalaryOverview(FIRST, { throughDate: '2026-11-20' }));
  });

  it('applies an entries-only re-read to the loaded rows', async () => {
    const { result } = renderSalaryOverview('2026-11-20');
    await landFull(0, FIRST);
    const before = result.current.overview;
    const reread = result.current.reloadEntries();
    expect(requests.entries[0].args.slice(1)).toEqual(['club', '2026-11-20']);
    requests.entries[0].resolve(CHANGES);
    await settle(reread);
    expect(result.current.overview).toEqual(withSalaryEntries(before, CHANGES));
    expect(requests.full).toHaveLength(1);
  });

  it('drops an entries-only re-read that lands after a newer full load', async () => {
    const { result } = renderSalaryOverview('2026-11-20');
    await landFull(0, FIRST);
    const reread = result.current.reloadEntries();
    let reload!: Promise<void>;
    act(() => { reload = result.current.reload({ silent: true }); });
    await landFull(1, RELOADED);
    await settle(reload);
    requests.entries[0].resolve(CHANGES);
    await settle(reread);
    expect(entryIds(result.current.overview)).toEqual(['p-reloaded']);
  });

  it('a stale entries-only re-read that fails does not start a fallback reload; a current one does', async () => {
    const { result } = renderSalaryOverview('2026-11-20');
    await landFull(0, FIRST);
    const stale = result.current.reloadEntries();
    let reload!: Promise<void>;
    act(() => { reload = result.current.reload({ silent: true }); });
    requests.entries[0].reject(new Error('offline'));
    await settle(stale);
    expect(requests.full).toHaveLength(2);
    await landFull(1, RELOADED);
    await settle(reload);

    const current = result.current.reloadEntries();
    requests.entries[1].reject(new Error('offline'));
    await act(async () => { await Promise.resolve(); });
    // The write already succeeded: a silent full reload, the figures stay on screen.
    expect(requests.full).toHaveLength(3);
    expect(result.current.loading).toBe(false);
    await landFull(2, RELOADED);
    await settle(current);
    expect(result.current.error).toBe(false);
    expect(entryIds(result.current.overview)).toEqual(['p-reloaded']);
  });

  it('drops a superseded full load that lands after an entries-only re-read', async () => {
    const { result } = renderSalaryOverview('2026-11-20');
    await landFull(0, FIRST);
    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => { first = result.current.reload({ silent: true }); });
    act(() => { second = result.current.reload({ silent: true }); });
    await landFull(2, RELOADED);
    await settle(second);
    const reread = result.current.reloadEntries();
    requests.entries[0].resolve(CHANGES);
    await settle(reread);
    expect(entryIds(result.current.overview)).toEqual(['p-recorded']);
    // The older full load lands last and is discarded.
    await landFull(1, FIRST);
    await settle(first);
    expect(entryIds(result.current.overview)).toEqual(['p-recorded']);
  });

  it('re-derives the loaded rows for a new business day without a load, then reads the new day', async () => {
    const { result, rerender } = renderSalaryOverview('2026-11-20');
    await landFull(0, RELOADED);
    rerender('2026-11-21');
    expect(requests.full).toHaveLength(1);
    expect(result.current.loading).toBe(false);
    expect(result.current.overview.throughDate).toBe('2026-11-21');
    expect(result.current.overview).toEqual(buildSalaryOverview(RELOADED, { throughDate: '2026-11-21' }));
    // One more day of pay is owed.
    expect(result.current.overview.byEmployee.ali.owed).toBe(2_100_000 - 300_000);

    const reread = result.current.reloadEntries();
    expect(requests.entries[0].args.slice(1)).toEqual(['club', '2026-11-21']);
    requests.entries[0].resolve(CHANGES);
    await settle(reread);
    expect(result.current.overview.throughDate).toBe('2026-11-21');
    expect(entryIds(result.current.overview)).toEqual(['p-recorded']);

    let reload!: Promise<void>;
    act(() => { reload = result.current.reload({ silent: true }); });
    expect(requests.full[1].args[2]).toEqual({ throughDate: '2026-11-21', employeeId: undefined });
    await landFull(1, RELOADED);
    await settle(reload);
    expect(result.current.overview).toEqual(buildSalaryOverview(RELOADED, { throughDate: '2026-11-21' }));
  });
});
