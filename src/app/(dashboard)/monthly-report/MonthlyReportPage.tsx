'use client';

// Route: /monthly-report

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { useClub } from '@/components/layout/DashboardShell';
import { ReportsTabs } from '../reports/ReportsTabs';
import { ReportsActions, ReportsHeader } from '../reports/ReportsHeader';
import {
  Card,
  DataTable,
  EmptyState,
  LoadErrorAlert,
  MonthPicker,
  useToast,
  SkeletonStatus,
} from '@/components/PresentationFoundation';
import { ReportTotals } from '@/components/reports/ReportTotals';
import { ChargedToStaffRow, SalaryRepaidShortagesRow } from '@/components/bar/ShortageChargeRows';
import { MonthlyReportSkeleton } from './MonthlyReportSkeleton';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { monthRange, yearMonthParam } from '@/lib/utils';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useBusinessPeriod } from '@/lib/useBusinessPeriod';
import { useMonthlyReport } from '@/lib/useClubMoney';
import { capitalizeFirst, formatCurrency, formatDate, formatYearMonth } from '@/lib/formatters';
import { canAccessPath } from '@/lib/permissions';
import type { MonthlyReportTotals } from '@/lib/calculations/monthlyReport';
import { BarChart2 } from 'lucide-react';
import { ExportButton, type ExportFile } from '@/components/ExportButton';
import { sheetFileName } from '@/lib/sheetExport';
import { dailyReportHref, debtsHref, financialAnalysisHref, moneyDetailsHref, rangeThrough, reportsHref, salaryHistoryHref, chargedToStaffHref } from '@/lib/detailLinks';

export default function MonthlyReportPage() {
  const t = useTranslations('monthlyReport');
  const tc = useTranslations('common');
  const ts = useTranslations('moneyTaken.sources');
  const tb = useTranslations('bar');
  const { selectedClubId, businessDayStartHour, role, featureAccess } = useClub();
  /** A figure or a day opens its records only on a page this member may open. */
  const linkIfAllowed = (href: string) => (role && canAccessPath(role, featureAccess, href.split('?')[0]) ? href : undefined);
  const { locale } = useAppLocale();
  // Business dates are ISO strings, so the business month is their YYYY-MM prefix.
  const businessToday = useBusinessToday(businessDayStartHour);
  const businessYearMonth = businessToday.slice(0, 7);
  const [month, setMonth] = useBusinessPeriod(businessYearMonth, selectedClubId);
  const router = useRouter();
  // `?month=YYYY-MM` (from another Reports tab) opens that month once.
  const searchParams = useSearchParams();
  const linkedMonth = useRef(yearMonthParam(searchParams.get('month')));
  useEffect(() => {
    const linked = linkedMonth.current;
    linkedMonth.current = null;
    if (linked && linked <= businessYearMonth) setMonth(linked);
  }, [businessYearMonth, setMonth]);

  // The month's day rows and totals (newest day first; totals are the month in one pass, MR-R06).
  const report = useMonthlyReport(selectedClubId, month);
  const { showToast, toastElement } = useToast();
  const { days: rows, totals } = report.data;
  const loading = report.loading;
  const loadError = report.error;

  const currency = tc('currency');

  /** The table as shown: one row per day, then the totals row. */
  function exportMonth(): ExportFile {
    // Bar costs are weighted averages with long fractions: two decimals are plenty in a file.
    const cells = (row: MonthlyReportTotals) => [
      row.manualIncome, row.debtIncome, row.gameClubExpenses, row.gameClubProfit, row.barSales,
      row.barCost, row.barExpenses, row.barProfit, row.stockPurchaseCost, row.barCashLeft,
    ].map((amount) => Math.round(amount * 100) / 100);
    // The game club and the bar are separate businesses: one band of columns each.
    const gameClub = { type: 'money', total: true, group: ts('game_club') } as const;
    const bar = { type: 'money', total: true, group: ts('bar') } as const;
    const { from, to } = monthRange(month);
    return {
      fileName: sheetFileName('monthly-report', from, to),
      sheets: [{
        name: t('title'),
        period: `${capitalizeFirst(formatYearMonth(month, locale), locale)} · ${tc('currency')}`,
        totalLabel: t('totals'),
        columns: [
          { header: t('date'), type: 'date' },
          { header: t('manualIncome'), ...gameClub },
          { header: t('debtIncome'), ...gameClub },
          { header: t('gameClubExpenses'), ...gameClub },
          { header: t('gameClubProfit'), ...gameClub, signed: true },
          { header: t('barSales'), ...bar },
          { header: t('costOfGoodsSold'), ...bar },
          { header: t('barExpenses'), ...bar },
          { header: tb('profit'), ...bar, signed: true },
          { header: t('inventoryPurchases'), ...bar },
          { header: tb('left'), ...bar, signed: true },
        ],
        rows: rows.map((row) => [row.date, ...cells(row)]),
      }],
    };
  }
  const signed = (amount: number) => (
    <span className={amount >= 0 ? 'font-semibold text-success-600' : 'font-semibold text-danger-600'}>{formatCurrency(amount)}</span>
  );
  const danger = (amount: number) => <span className="text-danger-600">{formatCurrency(amount)}</span>;

  // The game club and the bar are separate businesses: one row each, never added together.
  const monthBounds = monthRange(month);
  const barHref = linkIfAllowed(moneyDetailsHref('bar', monthBounds));
  // Profit is accounting profit: Financial Analysis of the month explains it, not the cash-left pages.
  const profitHref = linkIfAllowed(financialAnalysisHref(month));
  // Write-offs in the running month, that month's write-offs on Reports (owner) for a past one.
  const chargedHref = chargedToStaffHref(monthBounds, businessYearMonth, role === 'owner');
  // Why profit is not sales - cost - expenses (MR-R30, MR-R31): shortages charged to staff took
  // their cost off the bar's, and what staff repaid of them from salary is salary with no cash.
  const chargedRow = totals.barChargedToStaff > 0
    ? <ChargedToStaffRow amount={totals.barChargedToStaff} href={chargedHref ? linkIfAllowed(chargedHref) : undefined} />
    : undefined;
  const repaidRow = (amount: number) => (amount > 0
    ? <SalaryRepaidShortagesRow amount={amount} href={linkIfAllowed(salaryHistoryHref())} />
    : undefined);
  const totalFigures = {
    // Game Club income in its two parts, as on the daily report: each opens its own records.
    manualIncome: { href: linkIfAllowed(reportsHref(monthBounds, { category: 'income' })), label: t('manualIncome'), amount: totals.manualIncome },
    // New debt principal, not payments: the debts added in the month.
    debtIncome: { href: linkIfAllowed(debtsHref(monthBounds)), label: t('debtIncome'), amount: totals.debtIncome },
    gameClubExpenses: { href: linkIfAllowed(reportsHref(monthBounds, { category: 'expense', source: 'game_club' })), label: t('gameClubExpenses'), amount: totals.gameClubExpenses, rows: repaidRow(totals.gameClubSalaryRepaidShortages) },
    gameClubProfit: { href: profitHref, label: t('gameClubProfit'), amount: totals.gameClubProfit },
    barSales: { href: barHref, label: t('barSales'), amount: totals.barSales },
    // Goods cost is part of the bar's profit, which Financial Analysis breaks down; bar money details show cash, not it.
    costOfGoodsSold: { href: profitHref, label: t('costOfGoodsSold'), amount: totals.barCost, rows: chargedRow },
    barExpenses: { href: linkIfAllowed(reportsHref(monthBounds, { category: 'expense', source: 'bar' })), label: t('barExpenses'), amount: totals.barExpenses, rows: repaidRow(totals.barSalaryRepaidShortages) },
    barProfit: { href: profitHref, label: tb('profit'), amount: totals.barProfit },
    inventoryPurchases: { href: barHref, label: t('inventoryPurchases'), amount: totals.stockPurchaseCost },
    barCashLeft: { href: barHref, label: capitalizeFirst(tb('leftForPeriod', { period: formatYearMonth(month, locale) }), locale), amount: totals.barCashLeft },
  };

  return (
    <div>
      <div className="mb-5">
        <ReportsHeader
          title={t('title')}
          tabs={<ReportsTabs value="month" range={rangeThrough(monthBounds, businessToday)} />}
          actions={(
            <ReportsActions
              onSaved={async (message) => {
                showToast(message);
                await report.reload({ silent: true });
              }}
            />
          )}
          period={(
          <>
            <ExportButton build={exportMonth} disabled={loading || rows.length === 0} />
            <MonthPicker value={month} max={businessYearMonth} onChange={setMonth} className="w-full sm:w-64" />
          </>
        )}
        />
      </div>

      {loadError && (
        <LoadErrorAlert className="mb-4" retrying={loading} onRetry={() => void report.reload()}>
          {t('loadError')}
        </LoadErrorAlert>
      )}

      {loading ? (
        <SkeletonStatus><MonthlyReportSkeleton /></SkeletonStatus>
      ) : loadError ? null : rows.length === 0 ? (
        <Card><EmptyState icon={BarChart2} title={t('noData')} /></Card>
      ) : (
        <div className="space-y-4">
          <ReportTotals figures={totalFigures} currency={currency} barNote={t('barCashFormula')} />

          {/* Compared across rows, so phones keep the wide scrolling table (PresentationFoundation README). */}
          <DataTable
            stickyHeader
            label={t('title')}
            minWidth={1460}
            keyExtractor={(row) => row.date}
            onRowClick={linkIfAllowed(dailyReportHref('')) ? (row) => router.push(dailyReportHref(row.date)) : undefined}
            data={rows}
            columns={[
              { key: 'date', header: t('date'), sticky: true, render: (row) => <span className="font-medium text-gray-700">{formatDate(row.date, locale)}</span> },
              { key: 'manualIncome', header: t('manualIncome'), align: 'right', render: (row) => formatCurrency(row.manualIncome) },
              { key: 'debtIncome', header: t('debtIncome'), align: 'right', render: (row) => <span className="text-warning-600">{formatCurrency(row.debtIncome)}</span> },
              { key: 'gameClubExpenses', header: t('gameClubExpenses'), align: 'right', render: (row) => danger(row.gameClubExpenses) },
              { key: 'gameClubProfit', header: t('gameClubProfit'), align: 'right', render: (row) => signed(row.gameClubProfit) },
              { key: 'barSales', header: t('barSales'), align: 'right', render: (row) => formatCurrency(row.barSales) },
              { key: 'barCost', header: t('costOfGoodsSold'), align: 'right', render: (row) => danger(row.barCost) },
              { key: 'barExpenses', header: t('barExpenses'), align: 'right', render: (row) => danger(row.barExpenses) },
              { key: 'barProfit', header: tb('profit'), align: 'right', render: (row) => signed(row.barProfit) },
              { key: 'stockPurchaseCost', header: t('inventoryPurchases'), align: 'right', render: (row) => danger(row.stockPurchaseCost) },
              { key: 'barCashLeft', header: tb('left'), align: 'right', render: (row) => signed(row.barCashLeft) },
            ]}
            footer={{
              date: t('totals'),
              manualIncome: formatCurrency(totals.manualIncome),
              debtIncome: <span className="text-warning-600">{formatCurrency(totals.debtIncome)}</span>,
              gameClubExpenses: danger(totals.gameClubExpenses),
              gameClubProfit: signed(totals.gameClubProfit),
              barSales: formatCurrency(totals.barSales),
              barCost: danger(totals.barCost),
              barExpenses: danger(totals.barExpenses),
              barProfit: signed(totals.barProfit),
              stockPurchaseCost: danger(totals.stockPurchaseCost),
              barCashLeft: signed(totals.barCashLeft),
            }}
          />
        </div>
      )}
      {toastElement}
    </div>
  );
}
