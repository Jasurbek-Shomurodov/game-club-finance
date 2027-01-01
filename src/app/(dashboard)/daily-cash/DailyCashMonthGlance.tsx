'use client';

import { useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { CalendarCheck, CalendarX2 } from 'lucide-react';
import { Badge, CalendarSkeleton, Card, DonutSkeleton, EmptyState, GlanceStatSkeleton, LoadErrorAlert, SectionHeading, SegmentedControl, Skeleton, SkeletonCard } from '@/components/PresentationFoundation';
import { CalendarHeatmap } from '@/components/charts/CalendarHeatmap';
import { WeekdayBars } from '@/components/charts/WeekdayBars';
import { ChangeHint, GlanceStat } from '@/components/charts/GlanceStat';
import { toPaymentMethodSlices } from '@/components/charts/donutSlices';
import { chartColors } from '@/components/dashboard/ChartCard';
import { loadChart } from '@/components/charts/lazyChart';
import { averageByWeekday } from '@/lib/calculations/insights';
import {
  changeRatio,
  dailyCashMonthGlance,
  lastDueCashDay,
  monthToDateTotal,
  type DailyCashGlanceEntry,
  type DailyCashMethod,
} from '@/lib/calculations/pageGlance';
import { fetchDailyCashGlanceRows } from '@/lib/repositories/dailyCash';
import { createClient } from '@/lib/supabase/client';
import { useClubQuery } from '@/lib/useClubQuery';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { formatCurrency, formatDateShort, formatYearMonth } from '@/lib/formatters';
import { monthRange, previousYearMonth } from '@/lib/utils';

const DonutBreakdown = dynamic(() => loadChart(() => import('@/components/charts/DonutBreakdown').then((module) => module.DonutBreakdown)), {
  ssr: false,
  loading: () => <DonutSkeleton />,
});

const MISSING_SHOWN = 10;

interface MonthRows {
  current: DailyCashGlanceEntry[];
  previous: DailyCashGlanceEntry[];
}

const EMPTY: MonthRows = { current: [], previous: [] };

/**
 * The selected date's month beside the cash form: how much came in so far and
 * against last month at the same point, the days still without an entry, a
 * calendar to jump to any day, and how the money came in.
 */
export function DailyCashMonthGlance({ clubId, date, today, enabledPaymentMethods, version, onSelectDate, monthIncomeHref }: {
  clubId: string | null;
  /** The date open in the form; its month is shown. */
  date: string;
  /** The club's business today: later days are not expected yet. */
  today: string;
  enabledPaymentMethods: readonly string[];
  /** Another one after a save or delete, or when the open day's Terminal changed in Telegram, so the month reloads. */
  version: string;
  onSelectDate: (date: string) => void;
  /** Builds the link behind the month total, or returns nothing when the viewer may not open that page. */
  monthIncomeHref?: (range: { from: string; to: string }) => string | undefined;
}) {
  const t = useTranslations('glance');
  const td = useTranslations('dailyCash');
  const tc = useTranslations('common');
  const yearMonth = date.slice(0, 7);
  const previousMonth = previousYearMonth(yearMonth);
  const currency = tc('currency');
  const { locale } = useAppLocale();

  const load = useCallback(async (): Promise<MonthRows> => {
    void version;
    if (!clubId) return EMPTY;
    const supabase = createClient();
    const rows = await fetchDailyCashGlanceRows(supabase, clubId, monthRange(previousMonth).from, monthRange(yearMonth).to);
    return {
      current: rows.filter((row) => row.date.startsWith(yearMonth)),
      previous: rows.filter((row) => row.date.startsWith(previousMonth)),
    };
  }, [clubId, previousMonth, yearMonth, version]);
  const query = useClubQuery<MonthRows>(clubId ? load : null, EMPTY);

  const { current: currentRows, previous: previousRows } = query.data;
  // Today is still being worked: it is expected only once it has an entry.
  const dueThrough = useMemo(() => lastDueCashDay(today, new Set(currentRows.map((row) => row.date))), [currentRows, today]);
  const glance = useMemo(() => dailyCashMonthGlance(currentRows, yearMonth, dueThrough), [currentRows, yearMonth, dueThrough]);
  const previous = useMemo(() => dailyCashMonthGlance(previousRows, previousMonth, dueThrough), [previousRows, previousMonth, dueThrough]);
  const comparedDays = Math.max(1, glance.expectedDays);
  const previousToDate = monthToDateTotal(previous.values, previousMonth, comparedDays);
  const change = glance.expectedDays ? changeRatio(glance.total, previousToDate) : null;
  const throughDay = glance.expectedDays ? `${yearMonth}-${String(glance.expectedDays).padStart(2, '0')}` : null;
  const weekdays = useMemo(
    () => averageByWeekday(glance.values, { from: `${yearMonth}-01`, through: throughDay ?? `${yearMonth}-01` }),
    [glance.values, throughDay, yearMonth],
  );

  // Each method keeps its own colour (cash teal, terminal magenta, card lime, PlayStation pink).
  const slices = useMemo(() => toPaymentMethodSlices(
    (['cash', 'terminal', 'card', 'playstation'] as const)
      .filter((method) => method === 'playstation' || enabledPaymentMethods.includes(method) || glance.byMethod[method] > 0)
      .map((method: DailyCashMethod) => ({ key: method as string, label: td(method), value: glance.byMethod[method] }))
      // Apart from Terminal, once a day of the month has a QR amount.
      .concat(glance.qrIncome === null ? [] : [{ key: 'qr', label: tc('paymentMethods.qr'), value: glance.qrIncome }]),
    { key: 'other', label: t('other') },
  ), [glance.byMethod, glance.qrIncome, enabledPaymentMethods, t, tc, td]);

  const lastEntered = [...glance.values.keys()].sort().at(-1) ?? null;
  const missing = glance.missingDates;
  const terminalMissing = glance.terminalMissingDates;

  /** The first days of a list as chips that open them, and how many more there are. */
  const dayChips = (days: readonly string[], label: string) => (
    <>
      <SegmentedControl
        variant="chips"
        size="sm"
        label={label}
        value={date}
        onChange={onSelectDate}
        options={days.slice(0, MISSING_SHOWN).map((day) => ({ value: day, label: formatDateShort(day, locale) }))}
      />
      {days.length > MISSING_SHOWN && <span className="text-gray-500">{t('more', { count: days.length - MISSING_SHOWN })}</span>}
    </>
  );

  return (
    <Card as="section" aria-labelledby="daily-cash-month-glance">
      <SectionHeading
        title={<span id="daily-cash-month-glance">{capitalize(t('dailyCash.title', { month: formatYearMonth(yearMonth, locale) }))}</span>}
        description={t('dailyCash.description')}
      />

      {query.error ? (
        <LoadErrorAlert className="mt-4" retrying={query.loading} onRetry={() => void query.reload()}>{t('loadError')}</LoadErrorAlert>
      ) : query.loading ? (
        <div role="status" aria-label={tc('loading')}>
          <DailyCashMonthGlanceBodySkeleton />
        </div>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-5 border-y border-gray-200 py-4 lg:grid-cols-4">
            <GlanceStat
              label={t('dailyCash.monthToDate')}
              value={formatCurrency(glance.total)}
              unit={currency}
              href={monthIncomeHref?.(monthRange(yearMonth))}
              hint={<ChangeHint ratio={change} label={t('vsSameDays', { month: formatYearMonth(previousMonth, locale) })} locale={locale} />}
            />
            <GlanceStat
              label={t('dailyCash.average')}
              value={formatCurrency(Math.round(glance.averagePerEnteredDay))}
              unit={currency}
              hint={t('dailyCash.averageHint', { count: glance.enteredDays })}
            />
            <GlanceStat
              label={t('dailyCash.projected')}
              value={glance.projectedTotal === null ? '—' : formatCurrency(glance.projectedTotal)}
              unit={glance.projectedTotal === null ? undefined : currency}
              hint={previous.total > 0 ? t('dailyCash.lastMonthTotal', { amount: `${formatCurrency(previous.total)} ${currency}` }) : undefined}
            />
            <GlanceStat
              label={t('dailyCash.daysEntered')}
              value={`${glance.enteredDays}/${glance.expectedDays}`}
              tone={missing.length ? 'warning' : 'default'}
              hint={lastEntered ? t('dailyCash.lastEntry', { date: formatDateShort(lastEntered, locale) }) : t('dailyCash.noEntries')}
            />
          </div>

          {missing.length > 0 ? (
            <div className="mt-4 flex flex-wrap items-center gap-1.5 text-xs">
              <span className="mr-1 inline-flex items-center gap-1.5 font-medium text-warning-700">
                <CalendarX2 size={14} aria-hidden="true" />
                {t('dailyCash.missing', { count: missing.length })}
              </span>
              {dayChips(missing, t('dailyCash.missing', { count: missing.length }))}
            </div>
          ) : glance.expectedDays > 0 && (
            <p className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-success-700">
              <CalendarCheck size={14} aria-hidden="true" />
              {t('dailyCash.allEntered')}
            </p>
          )}

          {/* Days the total is without Terminal of: no report was approved (CASH-R81). */}
          {terminalMissing.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
              <Badge variant="warning" size="sm">{td('terminalReport.missing')}</Badge>
              {dayChips(terminalMissing, td('terminalReport.missing'))}
            </div>
          )}

          <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <div className="min-w-0">
              <SectionHeading as="h3" size="label" title={t('dailyCash.calendar')} className="mb-2" />
              <CalendarHeatmap
                yearMonth={yearMonth}
                values={glance.values}
                through={throughDay}
                today={date}
                color={chartColors.club}
                currency={currency}
                locale={locale}
                onSelectDay={onSelectDate}
                selectableThrough={today}
                legendLow={t('less')}
                legendHigh={t('moreLabel')}
              />
            </div>
            <div className="min-w-0 space-y-5">
              <div>
                <SectionHeading as="h3" size="label" title={t('dailyCash.byMethod')} className="mb-2" />
                {slices.length ? (
                  <DonutBreakdown size="sm" slices={slices} total={glance.total} totalLabel={t('dailyCash.monthToDate')} currency={currency} locale={locale} />
                ) : (
                  <EmptyState compact bordered title={t('dailyCash.noEntries')} />
                )}
              </div>
              {glance.enteredDays > 1 && (
                <div>
                  <SectionHeading as="h3" size="label" title={t('weekdayTitle')} className="mb-2" />
                  <WeekdayBars data={weekdays} color={chartColors.club} currency={currency} locale={locale} averageLabel={t('weekdayAverage')} />
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </Card>
  );
}

/** The glance under its heading: four figures, the missing-days line, the calendar beside the method donut and weekday bars. */
function DailyCashMonthGlanceBodySkeleton() {
  return (
    <div aria-hidden="true">
      <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-5 border-y border-gray-200 py-4 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => <GlanceStatSkeleton key={index} />)}
      </div>
      <Skeleton className="mt-4 h-9 w-72 max-w-full rounded-full bg-gray-100" />
      <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-2">
          <Skeleton className="h-3 w-24" />
          <CalendarSkeleton />
        </div>
        <div className="min-w-0 space-y-5">
          <div className="space-y-2">
            <Skeleton className="h-3 w-28" />
            <DonutSkeleton />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-3 w-32" />
            <div className="flex h-28 items-end gap-1.5">
              {[55, 70, 45, 80, 60, 95, 75].map((height, index) => (
                <Skeleton key={index} className="flex-1 rounded-b-sm rounded-t bg-gray-100" style={{ height: `${height}%` }} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The whole month card for the page's route skeleton. */
export function DailyCashMonthGlanceSkeleton() {
  return (
    <SkeletonCard>
      <Skeleton className="h-5 w-48 max-w-full" />
      <Skeleton className="mt-2 h-3 w-72 max-w-full bg-gray-100" />
      <DailyCashMonthGlanceBodySkeleton />
    </SkeletonCard>
  );
}

function capitalize(text: string): string {
  return text ? text[0].toLocaleUpperCase() + text.slice(1) : text;
}
