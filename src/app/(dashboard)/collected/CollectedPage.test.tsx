import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import { buildBarSummary } from '@/lib/calculations/barSummary';
import type { ClubBarSummary } from '@/lib/usecases/bar';
import { EMPTY_COLLECTED_MONEY, type CollectedMoneyRows } from '@/lib/usecases/moneyWhereabouts';
import CollectedPage from './CollectedPage';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/collected',
  useSearchParams: () => new URLSearchParams(),
}));
const club = vi.hoisted(() => ({ featureAccess: null as string[] | null, role: 'owner' }));
vi.mock('@/components/layout/DashboardShell', () => ({
  useClub: () => ({
    selectedClubId: 'club-1', businessDayStartHour: 6, enabledPaymentMethods: ['cash', 'terminal'], role: club.role, featureAccess: club.featureAccess,
  }),
}));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => 'browser client' }));
const useCase = vi.hoisted(() => ({ loadBarSummary: vi.fn(async () => null) }));
vi.mock('@/lib/usecases/bar', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/usecases/bar')>(),
  loadBarSummary: useCase.loadBarSummary,
}));

type Query<T> = { data: T; loading: boolean; error: boolean };
const queries = vi.hoisted(() => ({ page: null as unknown, bar: null as unknown, loadBar: null as null | (() => Promise<unknown>), nulls: 0 }));
// The page's club queries, in order: collected money's rows, the bar's summary and what can still be moved (null until they land).
vi.mock('@/lib/useClubQuery', () => ({
  useClubQuery: (load: (() => Promise<unknown>) | null, initial: unknown) => {
    if (initial === null) queries.nulls += 1;
    const isBar = initial === null && queries.nulls === 1;
    if (isBar) queries.loadBar = load;
    const movable = { data: null, loading: false, error: false };
    return { ...(initial !== null ? queries.page : isBar ? queries.bar : movable) as object, refreshing: false, reload: async () => undefined, setData: () => undefined };
  },
}));

const RANGE = { from: '2026-11-01', to: '2026-11-30' };
const rows: CollectedMoneyRows = {
  ...EMPTY_COLLECTED_MONEY,
  moves: [{ kind: 'collect', id: 'r1', date: '2026-11-03', method: 'cash', amount: 2_000_000, comment: null, createdBy: 'u1', createdAt: '2026-11-03T10:00:00Z' }],
};
const bar: ClubBarSummary = {
  period: buildBarSummary({ stockRows: [{ bar_income: 504_000, bar_cost: 0 }], shortageSalaryRows: [] }),
  taken: 0,
  tillNow: 44_000,
  tillBridge: null,
};

const render = () => renderToStaticMarkup(
  <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent">
      <CollectedPage requestedFrom={RANGE.from} requestedTo={RANGE.to} />
    </NextIntlClientProvider>
  </AppLocaleContext.Provider>,
);

describe('CollectedPage', () => {
  beforeEach(() => {
    Object.assign(club, { role: 'owner', featureAccess: null });
    useCase.loadBarSummary.mockClear();
    queries.loadBar = null;
    queries.nulls = 0;
    queries.page = { data: rows, loading: false, error: false } satisfies Query<CollectedMoneyRows>;
    queries.bar = { data: bar, loading: false, error: false } satisfies Query<ClubBarSummary | null>;
  });

  it("shows the bar's period right under the held card, read by the one bar use case for the club and the period", async () => {
    const html = render();
    const order = ['With the collector on', 'Bar for November 2026', 'Paid from collected'].map((text) => html.indexOf(text));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain('504 000');
    await queries.loadBar!();
    expect(useCase.loadBarSummary).toHaveBeenCalledWith('browser client', 'club-1', RANGE, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), { tillBridge: false });
  });

  it("keeps the rest of the page when only the bar's read fails", () => {
    queries.bar = { data: null, loading: false, error: true };
    const html = render();
    expect(html).toContain('Bar for November 2026');
    expect(html.split(messages.common.retry).length - 1).toBe(1);
    expect(html).toContain('With the collector on');
    expect(html).toContain('2 000 000');
    expect(html).not.toContain('504 000');
  });

  it('reads nothing of the bar without the reports feature', () => {
    Object.assign(club, { role: 'admin', featureAccess: ['daily_cash'] });
    const html = render();
    expect(queries.loadBar).toBeNull();
    expect(html).not.toContain('Bar for');
  });
});
