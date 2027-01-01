'use client';

// Route: /

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  PiggyBank,
} from 'lucide-react';
import { SIDE_ICONS } from '@/components/sideIcons';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { cn, yearMonthParam } from '@/lib/utils';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { capitalizeFirst, formatDateOnly, formatDateShort, formatDollars, formatPeriodName, formatYearMonth } from '@/lib/formatters';
import { useClub } from '@/components/layout/DashboardShell';
import {
  AmountCard,
  ButtonLink,
  Field,
  HelpButton,
  LoadErrorAlert,
  MetricMoney,
  MonthPicker,
  MonthScrubber,
  PageHeader,
  SectionHeading,
  StatTile,
  StatTileRow,
  toneForAmount,
  type MetricTone,
} from '@/components/PresentationFoundation';
import { canAccessPath } from '@/lib/permissions';
import { MoneyFlowSankeys } from '@/components/financial-analysis/MoneyFlowSankeys';
import { formatCurrency } from '@/lib/formatters';
import {
  calculateAverageDailyIncome,
  calculateAverageWeeklyIncome,
  buildDailySalesLines,
  countDashboardRangeDays,
  countDashboardRangeDaysThroughDate,
  gameClubIncomeParts,
  percentChange,
  projectRangeIncome,
  withRunningDailyAverages,
} from '@/lib/calculations/dashboardMetrics';
import {
  buildDashboardDataFromSnapshot,
  emptyDashboardData,
  getDashboardSnapshotRanges,
  type DashboardData,
  type DashboardSnapshotPayload,
} from '@/lib/calculations/dashboardSnapshot';
import { fetchDashboardSnapshot, fetchDashboardSnapshotFromTables } from '@/lib/supabase/dashboardSnapshot';
import { useReserve } from '@/lib/useReserve';
import {
  markPerformanceRpcAvailable,
  markPerformanceRpcMissing,
  shouldTryPerformanceRpc,
} from '@/lib/supabase/performanceRpc';
import { barBridgeLinks, barTillBridgeLinks, closingStockHref, dailyReportHref, dayRange, debtsHref, financialAnalysisHref, moneyDetailsHref, ownerProfitHref, reportsHref, salaryHistoryHref, chargedToStaffHref } from '@/lib/detailLinks';
import type { BarTillBridgeLine } from '@/lib/calculations/barTillBridge';
import { BAR_BALANCE_START } from '@/lib/calculations/collectedMoney';
import { loadBarTillBridge, loadBarTillNow } from '@/lib/usecases/bar';
import { useClubQuery } from '@/lib/useClubQuery';
import { expenseTotalsByCategory, periodProgress, valuesByDate } from '@/lib/calculations/insights';
import { SideGlanceCard, SideGlanceCardSkeleton } from '@/components/dashboard/SideGlanceCard';
import { DashboardDayDetails } from '@/components/dashboard/DashboardDayDetails';
import { ChartDayDetails } from '@/components/charts/ChartDayDetails';
import { buildDashboardDaySummary } from '@/lib/calculations/dashboardDay';
import { SALARY_REPAID_SHORTAGES_KEY } from '@/lib/calculations/financialAnalysis';
import { chartColors } from '@/components/dashboard/ChartCard';
import { loadChart } from '@/components/charts/lazyChart';
import { BarLeftModal } from './BarLeftModal';
import { FlowCardSkeleton, HEADLINE_GRID_CLASS, HEADLINE_GRID_FOUR_CLASS, TrendChartSkeleton } from './DashboardSkeleton';

// Daily sales heads with each side's total; the income trend with each side's average and how it moved.
function DailySalesLoading() {
  return <TrendChartSkeleton chart="dailySales" />;
}

function IncomeTrendLoading() {
  return <TrendChartSkeleton chart="incomeTrend" />;
}

const IncomeTrendChart = dynamic(
  () => loadChart(() => import('@/components/dashboard/IncomeTrendChart').then((module) => module.IncomeTrendChart)),
  { ssr: false, loading: IncomeTrendLoading },
);
const DailySalesLineChart = dynamic(
  () => loadChart(() => import('@/components/dashboard/DailySalesLineChart').then((module) => module.DailySalesLineChart)),
  { ssr: false, loading: DailySalesLoading },
);

/** A few figures for one side, under its money-flow Sankey; each opens the records behind it, or a dialog in place. */
function FlowFigures({ items, loading }: {
  /** `rows`: lines under a figure that open something of their own (`StatTileRow`). */
  items: Array<{ label: string; amount: number; currency: string; tone?: MetricTone; helper?: string; href?: string; onClick?: () => void; rows?: ReactNode }>;
  loading: boolean;
}) {
  return (
    <div className="mt-4 grid gap-2 sm:grid-cols-2">
      {items.map((item) => (
        // The "?" sits beside the tile, not inside its link: a button cannot live in a link.
        <div key={item.label} className="relative">
          <StatTile
            variant="soft"
            size="sm"
            href={loading ? undefined : item.href}
            onClick={loading ? undefined : item.onClick}
            label={<span className={cn(item.helper && 'pr-7')}>{item.label}</span>}
            tone={loading ? 'muted' : item.tone}
            value={loading ? '—' : <MetricMoney amount={item.amount} currency={item.currency} />}
            rows={loading ? undefined : item.rows}
            className="h-full"
          />
          {item.helper && (
            <HelpButton title={item.label} body={item.helper} className={cn('absolute top-1', (item.href || item.onClick) && !loading ? 'right-7' : 'right-1')} />
          )}
        </div>
      ))}
    </div>
  );
}

export interface InitialDashboardSnapshot {
  clubId: string;
  data: DashboardData;
  range: { from: string; to: string };
  /** Server time (ms) the snapshot was built. Older snapshots are shown but refetched. */
  generatedAt?: number;
}

// Browser Back can replay an old server payload from the router cache. Only a
// snapshot younger than this is trusted without a silent client refetch.
const INITIAL_SNAPSHOT_MAX_AGE_MS = 15_000;

function isInitialSnapshotFresh(snapshot: InitialDashboardSnapshot): boolean {
  if (typeof snapshot.generatedAt !== 'number') return false;
  return Date.now() - snapshot.generatedAt < INITIAL_SNAPSHOT_MAX_AGE_MS;
}

export default function DashboardPage({
  initialSnapshot = null,
}: {
  initialSnapshot?: InitialDashboardSnapshot | null;
}) {
  const { selectedClubId, businessDayStartHour, role, featureAccess, enabledPaymentMethods } = useClub();
  const router = useRouter();
  const { locale } = useAppLocale();
  const businessToday = useBusinessToday(businessDayStartHour);
  // The club's current business month unless an earlier one is picked ('' = current,
  // so the page follows the calendar into a new month by itself).
  const currentMonth = businessToday.slice(0, 7);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // An earlier month is kept in the link (`?month=`), so a reload, Back or a shared link opens it again (DASH-R27).
  const [pickedMonth, setPickedMonth] = useState(() => yearMonthParam(searchParams.get('month')) ?? '');
  const month = pickedMonth && pickedMonth < currentMonth ? pickedMonth : currentMonth;
  const isCurrentMonth = month === currentMonth;
  // The picker and the scrubber choose the same way: the current month is stored as '' so it keeps following the calendar.
  const pickMonth = (value: string) => setPickedMonth(value >= currentMonth ? '' : value);
  const linkedMonth = isCurrentMonth ? '' : month;
  useEffect(() => {
    const params = new URLSearchParams(searchParams.toString());
    if (linkedMonth) params.set('month', linkedMonth);
    else params.delete('month');
    const nextQuery = params.toString();
    if (nextQuery !== searchParams.toString()) {
      window.history.replaceState(null, '', nextQuery ? `${pathname}?${nextQuery}` : pathname);
    }
  }, [linkedMonth, pathname, searchParams]);
  const snapshotRanges = useMemo(() => getDashboardSnapshotRanges(businessToday, month), [businessToday, month]);
  const { range } = snapshotRanges;
  const initialSnapshotMatches = initialSnapshot?.clubId === selectedClubId
    && initialSnapshot.range.from === range.from
    && initialSnapshot.range.to === range.to;
  const [data, setData] = useState<DashboardData>(() => (
    initialSnapshotMatches ? initialSnapshot.data : emptyDashboardData
  ));
  const [loading, setLoading] = useState(!initialSnapshotMatches);
  const [error, setError] = useState(false);
  const [renderCharts, setRenderCharts] = useState(false);
  // "Bar left for {period}" (BarLeftModal): the bar's two bridges, opened from its tile and the till line under it.
  const [barLeftOpen, setBarLeftOpen] = useState(false);
  const openBarLeft = useCallback(() => setBarLeftOpen(true), []);
  const closeBarLeft = useCallback(() => setBarLeftOpen(false), []);
  const requestSequence = useRef(0);
  const chartsAnchorRef = useRef<HTMLDivElement>(null);
  // Freshness only decides whether to refetch; the matching snapshot is always
  // rendered first, so server and client markup stay identical.
  const [initialSnapshotFresh] = useState(() => (
    initialSnapshotMatches && initialSnapshot ? isInitialSnapshotFresh(initialSnapshot) : false
  ));
  const initialRequestKey = `${selectedClubId}:${range.from}:${range.to}`;
  /** Key of the data currently on screen; a refetch for the same key is silent. */
  const displayedRequestKey = useRef(initialSnapshotMatches ? initialRequestKey : '');
  const loadedRequestKey = useRef(initialSnapshotFresh ? initialRequestKey : '');
  const t = useTranslations('dashboard');
  const tc = useTranslations('common');
  const tf = useTranslations('financialAnalysis');
  const te = useTranslations('expenses');
  const tb = useTranslations('bar');
  const currency = tc('currency');

  const fetchDashboard = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    const requestId = ++requestSequence.current;
    const requestKey = `${selectedClubId}:${range.from}:${range.to}`;
    const isStale = () => requestId !== requestSequence.current;

    // Another club's or month's figures are on their way: the dialog must not show the old ones under a new name.
    if (!silent) setBarLeftOpen(false);

    if (!selectedClubId) {
      setData(emptyDashboardData);
      displayedRequestKey.current = '';
      setError(false);
      setLoading(false);
      return;
    }

    if (!silent) setLoading(true);
    setError(false);

    try {
      const supabase = createClient();
      let payload: DashboardSnapshotPayload | null = null;

      if (shouldTryPerformanceRpc()) {
        const snapshot = await fetchDashboardSnapshot(supabase, selectedClubId, snapshotRanges);
        if (isStale()) return;
        if (snapshot.error) throw snapshot.error;
        if (snapshot.data) {
          markPerformanceRpcAvailable();
          payload = snapshot.data;
        } else {
          markPerformanceRpcMissing();
        }
      }

      // Compatibility path for deployments where migration 030 has not reached
      // the database yet; it builds the same payload from table reads.
      if (!payload) {
        const fallback = await fetchDashboardSnapshotFromTables(supabase, selectedClubId, snapshotRanges);
        if (isStale()) return;
        if (fallback.error || !fallback.data) throw fallback.error;
        payload = fallback.data;
      }

      setData(buildDashboardDataFromSnapshot({ ...snapshotRanges, payload, businessToday, businessDayStartHour }));
      displayedRequestKey.current = requestKey;
      setLoading(false);
    } catch {
      if (isStale()) return;
      // Never leave another club's (or month's) figures on screen as if they
      // were this request's; a failed silent refresh keeps its own data.
      if (displayedRequestKey.current !== requestKey) {
        setData(emptyDashboardData);
        displayedRequestKey.current = '';
      }
      setError(true);
      setBarLeftOpen(false);
      setLoading(false);
    }
  }, [businessDayStartHour, businessToday, range.from, range.to, selectedClubId, snapshotRanges]);

  useEffect(() => {
    const requestKey = `${selectedClubId}:${range.from}:${range.to}`;
    if (loadedRequestKey.current === requestKey) return;
    loadedRequestKey.current = requestKey;

    // A stale server snapshot (or data already on screen for this key) stays
    // visible while it is refreshed in the background.
    void fetchDashboard({ silent: displayedRequestKey.current === requestKey });
  }, [fetchDashboard, range.from, range.to, selectedClubId]);

  const retryDashboard = useCallback(() => {
    void fetchDashboard();
  }, [fetchDashboard]);

  // The reserve is the owner's (/reserve): read only for those who can open it, and on its
  // own, so a slow or failed read never holds up the rest of the page. A failed read leaves
  // the figure blank (D5): a partial read would overstate it, so it is right or absent.
  const canSeeReserve = canAccessPath(role, featureAccess, '/reserve');
  // Today in the running month; a past month ends with its last day, so later moves never show in it.
  // Another month re-derives the figures from the ledgers already read (read through the business today).
  const reserveDate = isCurrentMonth ? businessToday : range.to;
  const reserveQuery = useReserve(selectedClubId, {
    throughDate: businessToday,
    asOf: reserveDate,
    enabled: Boolean(selectedClubId) && canSeeReserve,
  });
  const reserveKnown = !reserveQuery.error && reserveQuery.reserve.supported;
  // At the end of reserveDate, and the month's moves through it (reserveDate is always in `month`).
  const { on: reserveHoldings, monthMoves: reserveMoves } = reserveQuery.reserve;

  // "In the bar till now" under the bar's money left, only in the running month (a past month's
  // card is that month's alone): the use case Reports and the bar money details read, on its own,
  // so a slow or failed read never holds up the page; unknown, the line is left out.
  const loadTillNow = useMemo(
    () => (selectedClubId && isCurrentMonth ? () => loadBarTillNow(createClient(), selectedClubId, businessToday) : null),
    [businessToday, isCurrentMonth, selectedClubId],
  );
  const tillNowQuery = useClubQuery<number | null>(loadTillNow, null);
  const barTillNow = isCurrentMonth && !tillNowQuery.loading ? tillNowQuery.data : null;
  // From the month's bar left to the till now (DASH-R52): the month's figures the page already has
  // (`data.bar`) and the till above, so it reads only the till's flows and collected money's moves;
  // a failed read hides only the bridge.
  const barPeriodFigures = loading || error ? null : data.bar;
  const loadTillBridge = useMemo(
    () => (selectedClubId && barPeriodFigures && barTillNow !== null
      ? () => loadBarTillBridge(
        createClient(),
        selectedClubId,
        { range: { from: range.from, to: range.to }, period: barPeriodFigures, tillNow: barTillNow },
        businessToday,
      )
      : null),
    [barPeriodFigures, barTillNow, businessToday, range.from, range.to, selectedClubId],
  );
  const tillBridgeQuery = useClubQuery<BarTillBridgeLine[] | null>(loadTillBridge, null);

  useEffect(() => {
    if (loading || renderCharts) return;
    const anchor = chartsAnchorRef.current;
    if (!anchor || typeof IntersectionObserver === 'undefined') {
      setRenderCharts(true);
      return;
    }

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setRenderCharts(true);
      observer.disconnect();
    }, { rootMargin: '600px 0px' });
    observer.observe(anchor);
    return () => observer.disconnect();
  }, [loading, renderCharts]);

  // Each side's "vs last month" ends on its own latest entered day (getSideComparisonRanges).
  const { totals, comparison } = data;

  const incomeComparisonLabel = isCurrentMonth ? t('vsLastMonth') : t('vsPreviousMonth');

  const comparisonFor = (current: number, previous: number, label = incomeComparisonLabel) => {
    const value = percentChange(current, previous);
    return { value, label: value === null ? t('noComparisonData') : label };
  };

  const trend = useMemo(
    // Days after today have no data yet; drawing them only adds an empty tail.
    () => withRunningDailyAverages(
      data.trend.filter((row, index) => index === 0 || row.date <= businessToday),
      { gameClub: data.latestDailyCashEntryDate, bar: data.latestBarEntryDate },
    ).map((row) => ({
      ...row,
      // The day itself, for opening its report from a tapped bar.
      iso: row.date,
      date: formatDateShort(row.date, locale),
    })),
    [data.trend, data.latestDailyCashEntryDate, data.latestBarEntryDate, businessToday, locale],
  );
  const dailySales = useMemo(
    () => buildDailySalesLines(
      data.trend.filter((row, index) => index === 0 || row.date <= businessToday),
      data.ledgers.cashRows,
      { gameClub: data.latestDailyCashEntryDate, bar: data.latestBarEntryDate },
    // The day itself (iso) moves the full-screen chart and opens a tapped day's report.
    ).map((row) => ({ ...row, iso: row.date, date: formatDateShort(row.date, locale) })),
    [data.trend, data.ledgers.cashRows, data.latestDailyCashEntryDate, data.latestBarEntryDate, businessToday, locale],
  );
  /** A link only to pages this member can open. */
  const pathIfAllowed = (path: string) => (canAccessPath(role, featureAccess, path) ? path : undefined);
  const productsHref = pathIfAllowed('/products');
  const canOpenDailyReport = Boolean(pathIfAllowed('/daily-report'));
  // A tapped chart day opens its details; their button opens the day's daily report.
  const openDayReport = canOpenDailyReport ? (date: string) => router.push(dailyReportHref(date)) : undefined;
  // The day's figures come from the rows already on the page, the same ones the cards and charts read.
  // Money received and the debts paid back open that day's entries in Reports, for a member who may open it (D8).
  const canOpenReports = Boolean(pathIfAllowed('/reports'));
  // The shortage lines open where they are recorded: write-offs and salary history (DASH-R53).
  const canOpenSalaryHistory = Boolean(pathIfAllowed(salaryHistoryHref()));
  // A day of the running month opens Write-offs; an earlier day that day's write-offs on Reports (owner).
  const canOpenWriteOffs = Boolean(pathIfAllowed('/write-offs'));
  const ownerReports = role === 'owner' && canOpenReports;
  const chargedLinkOf = useCallback((iso: string) => {
    const href = chargedToStaffHref(dayRange(iso), currentMonth, ownerReports);
    return href && (href.startsWith('/reports') || canOpenWriteOffs) ? href : undefined;
  }, [canOpenWriteOffs, currentMonth, ownerReports]);
  const renderDayDetails = useCallback(
    (iso: string) => (
      <DashboardDayDetails
        summary={buildDashboardDaySummary(data.ledgers, iso)}
        paymentMethods={enabledPaymentMethods}
        links={{
          ...(canOpenReports ? {
            received: reportsHref(dayRange(iso), { category: 'money_in' }),
            debtsPaidBack: reportsHref(dayRange(iso), { category: 'debt_payment' }),
          } : {}),
          chargedToStaff: chargedLinkOf(iso),
          salaryRepaidShortages: canOpenSalaryHistory ? salaryHistoryHref() : undefined,
        }}
      />
    ),
    [canOpenReports, canOpenSalaryHistory, chargedLinkOf, data.ledgers, enabledPaymentMethods],
  );
  // A day tapped in a glance card (its calendar, its best or weakest day) opens the same details, named for that side.
  const [glanceDay, setGlanceDay] = useState<{ date: string; side: 'game_club' | 'bar' } | null>(null);
  const openGameClubDay = useCallback((date: string) => setGlanceDay({ date, side: 'game_club' }), []);
  const openBarDay = useCallback((date: string) => setGlanceDay({ date, side: 'bar' }), []);
  const closeGlanceDay = useCallback(() => setGlanceDay(null), []);
  const canOpenGameClubDetails = Boolean(pathIfAllowed('/game-club-money-details'));
  const canOpenBarDetails = Boolean(pathIfAllowed('/bar-money-details'));
  const canOpenAnalysis = Boolean(pathIfAllowed('/financial-analysis'));
  const glanceLinks = useMemo(() => ({
    game_club: { moneyDetails: canOpenGameClubDetails, reports: canOpenReports, financialAnalysis: canOpenAnalysis },
    bar: { moneyDetails: canOpenBarDetails, reports: canOpenReports, financialAnalysis: canOpenAnalysis },
  }), [canOpenAnalysis, canOpenBarDetails, canOpenGameClubDetails, canOpenReports]);
  // The month so far, day by day, as the small line beside each income figure.
  const sparkDays = useMemo(
    () => data.trend.filter((row) => row.date <= businessToday),
    [data.trend, businessToday],
  );
  const gameClubSpark = useMemo(() => sparkDays.map((row) => row.gameClubIncome), [sparkDays]);
  const barSpark = useMemo(() => sparkDays.map((row) => row.barSales), [sparkDays]);
  // PlayStation money is collected with each day's cash, so its line comes from the same cash rows.
  const playstationSpark = useMemo(() => {
    const byDate = new Map<string, number>();
    for (const row of data.ledgers.cashRows) {
      byDate.set(row.date, (byDate.get(row.date) ?? 0) + Number(row.playstation_income ?? 0));
    }
    return sparkDays.map((row) => byDate.get(row.date) ?? 0);
  }, [data.ledgers.cashRows, sparkDays]);
  const averageBarDayCount = countDashboardRangeDaysThroughDate(range, data.latestBarEntryDate);
  const averageGameClubDayCount = countDashboardRangeDaysThroughDate(range, data.latestDailyCashEntryDate);
  const averageGameClubIncome = calculateAverageDailyIncome(totals.gameClubIncome, averageGameClubDayCount);
  const averageBarIncome = calculateAverageDailyIncome(totals.barSales, averageBarDayCount);
  const averageWeeklyGameClubIncome = calculateAverageWeeklyIncome(totals.gameClubIncome, averageGameClubDayCount);
  const averageWeeklyBarIncome = calculateAverageWeeklyIncome(totals.barSales, averageBarDayCount);
  // Where the month is heading if the remaining days earn like the entered ones.
  const rangeDays = countDashboardRangeDays(range);
  const paceNote = (total: number, elapsedDays: number) => {
    const projected = isCurrentMonth ? projectRangeIncome(total, elapsedDays, rangeDays) : null;
    return projected === null ? undefined : `${t('onPaceFor')}: ${formatCurrency(projected)} ${currency}`;
  };


  const gameClubIncomeSplit = gameClubIncomeParts(totals);
  const gameClubPace = paceNote(totals.gameClubIncome, averageGameClubDayCount);

  const gameClubDetailsHref = canOpenGameClubDetails ? moneyDetailsHref('game_club', range) : undefined;
  const barDetailsHref = canOpenBarDetails ? moneyDetailsHref('bar', range) : undefined;
  const periodLabel = `${formatDateShort(range.from, locale)} – ${formatDateShort(range.to, locale)}`;
  // The dollars stay dollars: they are not counted into the sums above them.
  const reserveNotes = reserveKnown ? [
    reserveHoldings.usd > 0 ? t('reserveDollars', { amount: formatDollars(reserveHoldings.usd) }) : null,
    reserveMoves.in > 0 || reserveMoves.out > 0
      ? t(isCurrentMonth ? 'reserveMovesThisMonth' : 'reserveMovesThatMonth', {
        in: `${formatCurrency(reserveMoves.in)} ${currency}`,
        out: `${formatCurrency(reserveMoves.out)} ${currency}`,
      })
      : null,
  ].filter((note): note is string => note !== null) : [];
  const inventoryHelper = data.hasInventoryComparisonData
    ? `${isCurrentMonth ? t('lastMonthInventoryValue') : t('previousMonthInventoryValue')}: ${formatCurrency(data.inventoryComparisonValue)} ${currency}`
    : isCurrentMonth ? t('lowStockAlertsCount', { count: data.lowStockCount }) : '';
  const inventoryNote = `${isCurrentMonth ? t('inventoryValueDesc') : t('inventoryValueMonthEndDesc')} ${inventoryHelper}`.trim();

  // The money flows come from the same snapshot as the cards, so the two always agree.
  const { ledgers } = data;

  // "At a glance": each side's month day by day, from the same snapshot as the cards.
  const gameClubByDate = useMemo(() => valuesByDate(data.trend, (row) => row.gameClubIncome), [data.trend]);
  const barByDate = useMemo(() => valuesByDate(data.trend, (row) => row.barSales), [data.trend]);
  const categoryLabel = useCallback((category: string) => {
    const key = `categories.${category}`;
    return te.has(key) ? te(key as Parameters<typeof te>[0]) : category.replace(/_/g, ' ');
  }, [te]);
  // Reserve-paid purchases stay in each side's expenses and profit, so the donut keeps them too.
  // Shortages repaid from salary are each side's own slice (DASH-R53): in profit, never cash
  // salary, so the ring still closes on income; the bar's cost is already net of what was charged.
  const repaidSlice = useCallback((value: number) => (value > 0
    ? [{ key: SALARY_REPAID_SHORTAGES_KEY, label: tb('shortages.salaryRepaid'), value }]
    : []), [tb]);
  const gameClubSpending = useMemo(
    () => [
      ...expenseTotalsByCategory(ledgers.expenseRows, 'game_club', { includeReservePaid: true }).map(({ category, value }) => ({ key: category, label: categoryLabel(category), value })),
      ...repaidSlice(totals.gameClubSalaryRepaidShortages),
    ],
    [ledgers.expenseRows, categoryLabel, repaidSlice, totals.gameClubSalaryRepaidShortages],
  );
  const barSpending = useMemo(
    () => [
      { key: 'barCost', label: tf('barCost'), value: totals.barCost },
      ...expenseTotalsByCategory(ledgers.expenseRows, 'bar', { includeReservePaid: true }).map(({ category, value }) => ({ key: category, label: categoryLabel(category), value })),
      ...repaidSlice(totals.barSalaryRepaidShortages),
    ],
    [ledgers.expenseRows, categoryLabel, repaidSlice, totals.barCost, totals.barSalaryRepaidShortages, tf],
  );
  const monthProgress = periodProgress(range, businessToday);

  // The bar's three figures by one name on every screen (docs/plans/one-bar-use-case.md).
  const barPeriod = formatPeriodName(range.from, range.to, locale);
  const barBridgeLinksForMonth = barBridgeLinks(range, (path) => Boolean(pathIfAllowed(path)), { currentMonth, owner: role === 'owner' });
  // The bridge starts at the month's bar left the first figure shows; a read that saw other rows is left out.
  const barTillBridge = barTillNow !== null && !tillBridgeQuery.loading && !tillBridgeQuery.error
    && tillBridgeQuery.data?.find((line) => line.key === 'periodLeft')?.amount === totals.barIncome
    && tillBridgeQuery.data.at(-1)?.amount === barTillNow
    ? tillBridgeQuery.data
    : null;
  const barTillNowRow = barTillNow !== null ? (
    <StatTileRow
      label={tb('tillNow')}
      value={<MetricMoney amount={barTillNow} currency={currency} />}
      // The same dialog as the tile's: it ends in this figure, whose line there opens Reports.
      onClick={openBarLeft}
      ariaLabel={`${tb('tillNow')}: ${formatCurrency(barTillNow)} ${currency}`}
    />
  ) : undefined;

  const detailsLink = (href: string) => (
    <ButtonLink href={href} variant="ghost" size="sm" iconRight={<ArrowRight size={15} aria-hidden="true" />}>
      {t('details')}
    </ButtonLink>
  );

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title={t('title')}
        className="mb-0"
        action={(
          <div className="sm:flex sm:items-end sm:gap-3">
            {/* The recent months at a glance where a wide screen has room; the picker stays for older months and on phones. */}
            <div className="hidden 2xl:block">
              <MonthScrubber value={month} max={currentMonth} months={6} onChange={pickMonth} className="w-80" />
            </div>
            <Field label={t('month')} className="sm:w-56">
              <MonthPicker value={month} max={currentMonth} onChange={pickMonth} />
            </Field>
          </div>
        )}
      />

      {error && (
        <LoadErrorAlert retrying={loading} onRetry={retryDashboard}>
          {t('loadErrorDashboard')}
        </LoadErrorAlert>
      )}

      {/* After a failed load the figures are unknown, not zero: show only the error. */}
      {!error && (
        <>
          {/* Headline numbers: the figures an owner checks first. */}
          <div className={canSeeReserve ? HEADLINE_GRID_CLASS : HEADLINE_GRID_FOUR_CLASS}>
            <AmountCard
              loading={loading}
              currency={currency}
              label={t('gameClubIncome')}
              // The income entries behind it, as the daily report opens them.
              href={pathIfAllowed('/reports') && reportsHref(range, { category: 'income' })}
              amount={totals.gameClubIncome}
              icon={SIDE_ICONS.gameClub}
              accent="club"
              comparison={comparisonFor(comparison.gameClub.current.gameClubIncome, comparison.gameClub.previous.gameClubIncome)}
              // The list it opens holds the daily cash only: name both parts, so its total is on the card.
              helper={(
                <>
                  <span className="block">{t('incomeParts', { cash: `${formatCurrency(gameClubIncomeSplit.dailyCash)} ${currency}`, debts: `${formatCurrency(gameClubIncomeSplit.newDebts)} ${currency}` })}</span>
                  {gameClubPace && <span className="block">{gameClubPace}</span>}
                </>
              )}
              helperLines={isCurrentMonth ? 2 : 1}
              sparkline={gameClubSpark}
            />
            {/* PlayStation money is part of Game Club income, collected with the daily cash. */}
            <AmountCard
              loading={loading}
              currency={currency}
              label={t('playstationIncome')}
              href={pathIfAllowed('/reports') && reportsHref(range, { category: 'income' })}
              amount={totals.playstationIncome}
              icon={SIDE_ICONS.playstation}
              accent="playstation"
              comparison={comparisonFor(comparison.gameClub.current.playstationIncome, comparison.gameClub.previous.playstationIncome)}
              helper={paceNote(totals.playstationIncome, averageGameClubDayCount)}
              sparkline={playstationSpark}
            />
            <AmountCard
              loading={loading}
              currency={currency}
              label={t('barSales')}
              href={barDetailsHref}
              amount={totals.barSales}
              icon={SIDE_ICONS.bar}
              accent="bar"
              comparison={comparisonFor(comparison.bar.current.barSales, comparison.bar.previous.barSales)}
              helper={paceNote(totals.barSales, averageBarDayCount)}
              sparkline={barSpark}
            />
            {/* The game club and the bar are separate businesses: each keeps its own profit. */}
            <AmountCard
              loading={loading}
              currency={currency}
              label={t('gameClubNetProfit')}
              // Accounting profit: Financial Analysis of the month shows it; money details show cash left.
              href={pathIfAllowed('/financial-analysis') && financialAnalysisHref(month)}
              amount={totals.gameClubProfit}
              icon={totals.gameClubProfit < 0 ? ArrowDownRight : ArrowUpRight}
              accent="club"
              tone={toneForAmount(totals.gameClubProfit)}
              comparison={comparisonFor(comparison.gameClub.current.gameClubProfit, comparison.gameClub.previous.gameClubProfit)}
              helper={`${t('gameClubPaidExpenses')}: ${formatCurrency(totals.gameClubExpenses)} ${currency}`}
            />
            {/* The reserve's balance, as a link to its own page; the bar's profit is in its glance card below. */}
            {canSeeReserve && (
              <AmountCard
                loading={reserveQuery.loading}
                currency={currency}
                label={isCurrentMonth ? t('reserveNow') : t('reserveOn', { date: formatDateShort(range.to, locale) })}
                href={pathIfAllowed('/reserve')}
                amount={reserveKnown ? reserveHoldings.sums : null}
                icon={PiggyBank}
                accent="reserve"
                helper={reserveNotes.length > 0 ? reserveNotes.map((note) => <span key={note} className="block">{note}</span>) : undefined}
              />
            )}
          </div>

          {/* The month at a glance: each side on its own, never added together. */}
          <section aria-labelledby="dashboard-glance-heading" className="space-y-3">
            <SectionHeading
              title={<span id="dashboard-glance-heading">{capitalizeFirst(t('glanceSectionTitle', { month: formatYearMonth(month, locale) }), locale)}</span>}
              // Only a month still running has a "day N of M"; a finished one is simply whole.
              action={isCurrentMonth ? (
                <div className="flex min-w-44 items-center gap-3">
                  <span className="micro-label tabular-nums">{t('monthDayProgress', { elapsed: monthProgress.elapsed, total: monthProgress.total })}</span>
                  <span className="h-0.5 w-28 overflow-hidden rounded-full bg-gray-200" aria-hidden="true">
                    <span className="grow-x block h-full rounded-full bg-gray-950 transition-[width] duration-slow ease-out motion-reduce:transition-none" style={{ width: `${monthProgress.ratio * 100}%` }} />
                  </span>
                </div>
              ) : undefined}
            />
            {loading ? (
              <div className="grid gap-3 xl:grid-cols-2" role="status" aria-label={t('loading')}>
                <SideGlanceCardSkeleton />
                <SideGlanceCardSkeleton />
              </div>
            ) : (
              <div className="grid gap-3 xl:grid-cols-2">
                <SideGlanceCard
                  title={t('gameClub')}
                  icon={SIDE_ICONS.gameClub}
                  accent="club"
                  color={chartColors.club}
                  yearMonth={month}
                  range={range}
                  values={gameClubByDate}
                  through={data.latestDailyCashEntryDate}
                  today={businessToday}
                  income={totals.gameClubIncome}
                  profit={totals.gameClubProfit}
                  spending={gameClubSpending}
                  currency={currency}
                  locale={locale}
                  side="game_club"
                  links={glanceLinks.game_club}
                  onOpenDay={openGameClubDay}
                />
                <SideGlanceCard
                  title={t('bar')}
                  icon={SIDE_ICONS.bar}
                  accent="bar"
                  color={chartColors.bar}
                  yearMonth={month}
                  range={range}
                  values={barByDate}
                  through={data.latestBarEntryDate}
                  today={businessToday}
                  income={totals.barSales}
                  profit={totals.barProfit}
                  profitLabel={tb('profit')}
                  spending={barSpending}
                  currency={currency}
                  locale={locale}
                  side="bar"
                  links={glanceLinks.bar}
                  onOpenDay={openBarDay}
                />
              </div>
            )}
          </section>

          {/* Each business gets its own money flow; tapping a node opens the Sankey behind it. */}
          {loading ? (
            <div className="grid gap-3 2xl:grid-cols-2" role="status" aria-label={t('loading')}>
              <FlowCardSkeleton />
              <FlowCardSkeleton tillNow={isCurrentMonth} />
            </div>
          ) : (
            <MoneyFlowSankeys
              className="grid gap-3 2xl:grid-cols-2"
              canOpen={(path) => Boolean(pathIfAllowed(path))}
              ledgers={ledgers}
              range={range}
              periodLabel={periodLabel}
              locale={locale}
              currency={currency}
              gameClub={{
                title: tf('gameClubFlowTitle'),
                description: tf('flowDesc'),
                action: gameClubDetailsHref ? detailsLink(gameClubDetailsHref) : undefined,
                footer: (
                  <FlowFigures
                    loading={loading}
                    items={[
                      { href: gameClubDetailsHref, label: t('totalMoneyLeft'), helper: t('totalMoneyLeftDesc'), amount: totals.gameClubMoneyLeft, currency, tone: toneForAmount(totals.gameClubMoneyLeft) },
                      { href: pathIfAllowed('/debts') && (isCurrentMonth ? debtsHref() : debtsHref({ asOf: range.to })), label: isCurrentMonth ? t('activeDebts') : t('activeDebtsOn', { date: formatDateShort(range.to, locale) }), helper: t('activeDebtsDesc', { count: totals.activeDebtCount }), amount: totals.activeDebts, currency, tone: totals.activeDebts > 0 ? 'danger' : 'default' },
                      // Income with new debts over the days through the latest entry: no other page shows it, so it stays plain.
                      { label: t('averageDailyIncome'), helper: t('averageDailyClubIncomeDesc'), amount: averageGameClubIncome, currency },
                      { label: t('averageWeeklyIncome'), helper: t('averageWeeklyClubIncomeDesc'), amount: averageWeeklyGameClubIncome, currency },
                    ]}
                  />
                ),
              }}
              bar={{
                title: tf('barFlowTitle'),
                description: tf('flowDesc'),
                action: barDetailsHref ? detailsLink(barDetailsHref) : undefined,
                footer: (
                  <FlowFigures
                    loading={loading}
                    items={[
                      {
                        // From the profit the Sankey ends in to this figure, then to the till now: both lists in one dialog.
                        onClick: openBarLeft,
                        label: capitalizeFirst(tb('leftForPeriod', { period: barPeriod }), locale),
                        helper: barTillNowRow ? `${tb('leftHint')}.\n\n${tb('tillNow')}: ${tb('tillHint', { date: formatDateOnly(BAR_BALANCE_START, locale) })}.` : `${tb('leftHint')}.`,
                        amount: totals.barIncome,
                        currency,
                        tone: toneForAmount(totals.barIncome),
                        rows: barTillNowRow,
                      },
                      { href: isCurrentMonth ? productsHref : pathIfAllowed('/closing-stock') && closingStockHref(range.to), label: t('inventoryValue'), helper: inventoryNote, amount: totals.inventoryValue, currency },
                      { label: t('averageDailyIncome'), helper: t('averageDailyBarIncomeDesc'), amount: averageBarIncome, currency },
                      { label: t('averageWeeklyIncome'), helper: t('averageWeeklyBarIncomeDesc'), amount: averageWeeklyBarIncome, currency },
                    ]}
                  />
                ),
              }}
            />
          )}

          {!renderCharts ? (
            <div ref={chartsAnchorRef} className="space-y-4" role="status" aria-label={t('loading')}>
              <TrendChartSkeleton chart="dailySales" />
              <TrendChartSkeleton chart="incomeTrend" />
            </div>
          ) : (
            // Once rendered, the chart stays mounted across range/club changes and is
            // dimmed while the next data loads instead of swapping to a skeleton.
            <div
              className={cn('space-y-4 transition-opacity motion-reduce:transition-none', loading && 'pointer-events-none opacity-60')}
              aria-busy={loading || undefined}
            >
              <DailySalesLineChart data={dailySales} onSelectDay={openDayReport} renderDayDetails={renderDayDetails} />
              <IncomeTrendChart
                data={trend}
                onSelectDay={openDayReport}
                renderDayDetails={renderDayDetails}
                link={(
                  <ButtonLink
                    href={financialAnalysisHref(month)}
                    variant="ghost"
                    size="sm"
                    iconRight={<ArrowRight size={15} aria-hidden="true" />}
                  >
                    {t('analysisLinkAction')}
                  </ButtonLink>
                )}
              />
            </div>
          )}
        </>
      )}

      {/* The one day dialog of the glance cards; the trend charts carry their own. */}
      <ChartDayDetails
        open={glanceDay !== null}
        onClose={closeGlanceDay}
        date={glanceDay?.date ?? null}
        summary={glanceDay ? renderDayDetails(glanceDay.date) : undefined}
        size="xl"
        rows={[]}
        currency={currency}
        description={glanceDay ? t(glanceDay.side === 'bar' ? 'bar' : 'gameClub') : undefined}
        onOpenDay={openDayReport}
      />

      {/* From the bar's profit to its money left (the tile), and in the running month on to the till now (DASH-R50, R52). */}
      <BarLeftModal
        open={barLeftOpen}
        onClose={closeBarLeft}
        bridge={data.bar.bridge}
        bridgeLinks={barBridgeLinksForMonth}
        period={barPeriod}
        tillNow={barTillNow}
        tillBridge={barTillBridge}
        tillLoading={isCurrentMonth && (tillNowQuery.loading || tillBridgeQuery.loading)}
        tillLinks={{
          ...barTillBridgeLinks(range, { canOpen: (path) => Boolean(pathIfAllowed(path)), periodLeft: false }),
          periodLeft: barDetailsHref,
          // How the till is made lives on Reports, as on the bar money details page.
          tillNow: pathIfAllowed('/reports') && reportsHref(range),
        }}
        ownerWithdrawals={Boolean(pathIfAllowed(ownerProfitHref()))}
      />
    </div>
  );
}
