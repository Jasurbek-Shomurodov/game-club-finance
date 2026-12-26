'use client';

// Route: /daily-report

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { useClub } from '@/components/layout/DashboardShell';
import { ReportsTabs } from '../reports/ReportsTabs';
import { ReportsActions, ReportsHeader } from '../reports/ReportsHeader';
import {
  Card,
  DataTable,
  DatePicker,
  EmptyState,
  CategoryIcon,
  LoadErrorAlert,
  Modal,
  Money,
  useToast,
  SectionHeading,
  SkeletonStatus,
  StatTile,
  TappableSurface,
} from '@/components/PresentationFoundation';
import { ReportTotals } from '@/components/reports/ReportTotals';
import { ProductNameCell } from '@/components/bar/ProductNameCell';
import { ChargedToStaffRow, SalaryRepaidShortagesRow } from '@/components/bar/ShortageChargeRows';
import { DailyReportSkeleton } from './DailyReportSkeleton';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useBusinessPeriod } from '@/lib/useBusinessPeriod';
import { useDailyReport } from '@/lib/useClubMoney';
import { useClubQuery } from '@/lib/useClubQuery';
import type { ProductLanguageNames } from '@/lib/productNames';
import { createClient } from '@/lib/supabase/client';
import { fetchProductLanguageNames } from '@/lib/supabase/products';
import { capitalizeFirst, formatCurrency, formatNumber, formatPeriodName } from '@/lib/formatters';
import { isoDateParam } from '@/lib/utils';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { PaymentDetails } from '@/components/financial-analysis/PaymentDetails';
import { qrIncomeOf } from '@/lib/calculations/qrMoney';
import { canAccessPath } from '@/lib/permissions';
import { ChevronRight, FileText } from 'lucide-react';
import type { Expense } from '@/types';
import { closingStockHref, dayRange, debtsHref, financialAnalysisHref, moneyDetailsHref, reportsHref, salaryHistoryHref, chargedToStaffHref } from '@/lib/detailLinks';

const NO_PRODUCT_NAMES: ReadonlyMap<string, ProductLanguageNames> = new Map();

export default function DailyReportPage() {
  const t = useTranslations('dailyReport');
  const tc = useTranslations('common');
  const te = useTranslations('expenses');
  const tb = useTranslations('bar');
  const { selectedClubId, businessDayStartHour, role, featureAccess } = useClub();
  /** A figure opens its records only on a page this member may open. */
  const linkIfAllowed = (href: string) => (role && canAccessPath(role, featureAccess, href.split('?')[0]) ? href : undefined);

  const businessToday = useBusinessToday(businessDayStartHour);
  const [date, setDate] = useBusinessPeriod(businessToday, selectedClubId);
  const router = useRouter();
  const { locale } = useAppLocale();
  const [selectedExpense, setSelectedExpense] = useState<Expense | null>(null);
  // `?date=YYYY-MM-DD` (from a Monthly Report row) opens that day once.
  const searchParams = useSearchParams();
  const linkedDate = useRef(isoDateParam(searchParams.get('date')));
  useEffect(() => {
    const linked = linkedDate.current;
    linkedDate.current = null;
    if (linked && linked <= businessToday) setDate(linked);
  }, [businessToday, setDate]);

  // The day's records and every card's figure (one calculateFinancialReportTotals over them).
  const report = useDailyReport(selectedClubId, date);
  // The day's rows carry the products' main names; the names per language come beside them.
  const fetchNames = useCallback(
    async () => (selectedClubId ? fetchProductLanguageNames(createClient(), selectedClubId) : NO_PRODUCT_NAMES),
    [selectedClubId],
  );
  const { data: productNames } = useClubQuery(fetchNames, NO_PRODUCT_NAMES);
  const { showToast, toastElement } = useToast();
  const { cashEntry, stockCounts, expenses, manualIncome, debtIncome, totals: reportTotals, hasData } = report.data;
  const loading = report.loading;
  const loadError = report.error;

  const currency = tc('currency');
  const expenseLabel = (category: string) => (te.has(`categories.${category}`) ? te(`categories.${category}` as Parameters<typeof te>[0]) : category);

  // The game club and the bar are separate businesses: one row each, never added together.
  const day = dayRange(date);
  // Profit is accounting profit: Financial Analysis of the day's month explains it. Money
  // details explain cash left, a different figure, so only the bar's cash figures open them.
  const profitHref = linkIfAllowed(financialAnalysisHref(date.slice(0, 7)));
  const barHref = linkIfAllowed(moneyDetailsHref('bar', day));
  const stockHref = linkIfAllowed(closingStockHref(date));
  const incomeHref = linkIfAllowed(reportsHref(day, { category: 'income' }));
  const linkTo = (href: string | undefined) => (href ? linkIfAllowed(href) : undefined);
  // Why profit is not sales - cost - expenses (DR-R33, DR-R34): shortages charged to staff took
  // their cost off the bar's, and what staff repaid of them from salary is salary with no cash.
  const chargedRow = reportTotals.barChargedToStaff > 0
    ? <ChargedToStaffRow amount={reportTotals.barChargedToStaff} href={linkTo(chargedToStaffHref(day, businessToday.slice(0, 7), role === 'owner'))} />
    : undefined;
  const repaidRow = (amount: number) => (amount > 0
    ? <SalaryRepaidShortagesRow amount={amount} href={linkIfAllowed(salaryHistoryHref())} />
    : undefined);
  const totalFigures = {
    manualIncome: { href: incomeHref, label: t('manualIncome'), amount: manualIncome },
    // Debt income is new debt principal, not payments: it opens the debts added that day.
    debtIncome: { href: linkIfAllowed(debtsHref(day)), label: t('debtIncome'), amount: debtIncome },
    gameClubExpenses: { href: linkIfAllowed(reportsHref(day, { category: 'expense', source: 'game_club' })), label: t('gameClubExpenses'), amount: reportTotals.gameClubExpenses, rows: repaidRow(reportTotals.gameClubSalaryRepaidShortages) },
    gameClubProfit: { href: profitHref, label: t('gameClubProfit'), amount: reportTotals.gameClubProfit },
    barSales: { href: stockHref, label: t('barSales'), amount: reportTotals.barSales },
    // Goods cost is part of the bar's profit, which Financial Analysis breaks down.
    costOfGoodsSold: { href: profitHref, label: t('costOfGoodsSold'), amount: reportTotals.barCost, rows: chargedRow },
    barExpenses: { href: linkIfAllowed(reportsHref(day, { category: 'expense', source: 'bar' })), label: t('barExpenses'), amount: reportTotals.barExpenses, rows: repaidRow(reportTotals.barSalaryRepaidShortages) },
    barProfit: { href: profitHref, label: tb('profit'), amount: reportTotals.barProfit },
    inventoryPurchases: { href: barHref, label: t('inventoryPurchases'), amount: reportTotals.stockPurchaseCost },
    barCashLeft: { href: barHref, label: capitalizeFirst(tb('leftForPeriod', { period: formatPeriodName(date, date, locale) }), locale), amount: reportTotals.barCashLeft },
  };

  const cashBreakdown = cashEntry
    ? [
        { label: tc('paymentMethods.cash'), amount: cashEntry.cash_income },
        { label: tc('paymentMethods.terminal'), amount: cashEntry.terminal_income },
        { label: tc('paymentMethods.qr'), amount: qrIncomeOf(cashEntry) ?? 0 },
        { label: tc('paymentMethods.card'), amount: cashEntry.card_income },
        { label: t('playstation'), amount: cashEntry.playstation_income ?? 0 },
      ].filter((item) => item.amount > 0)
    : [];

  return (
    <div>
      <div className="mb-5">
        <ReportsHeader
          title={t('title')}
          tabs={<ReportsTabs value="day" range={dayRange(date)} />}
          actions={(
            <ReportsActions
              onSaved={async (message) => {
                showToast(message);
                await report.reload({ silent: true });
              }}
            />
          )}
          period={<DatePicker ariaLabel={t('date')} value={date} max={businessToday} onChange={setDate} className="w-full sm:w-64" />}
        />
      </div>

      {loadError && (
        <LoadErrorAlert className="mb-4" retrying={loading} onRetry={() => void report.reload()}>
          {t('loadError')}
        </LoadErrorAlert>
      )}

      {loading ? (
        <SkeletonStatus><DailyReportSkeleton /></SkeletonStatus>
      ) : loadError ? null : !hasData ? (
        <Card><EmptyState icon={FileText} title={t('noData')} /></Card>
      ) : (
        <div className="space-y-6">
          <ReportTotals figures={totalFigures} currency={currency} barNote={t('barCashFormula')} />

          {cashEntry && (
            <Card>
              <SectionHeading size="sm" title={t('cashEntry')} />
              <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
                {cashBreakdown.map((item) => (
                  <StatTile key={item.label} href={incomeHref} label={item.label} value={formatCurrency(item.amount)} unit={currency} variant="soft" size="sm" />
                ))}
              </div>
              {cashEntry.comment && <p className="mt-3 text-sm text-gray-500">{cashEntry.comment}</p>}
            </Card>
          )}

          {stockCounts.length > 0 && (
            <Card padding="none">
              <div className="px-4 pt-4 sm:px-5 sm:pt-5">
                <SectionHeading size="sm" title={t('stockSummary')} />
              </div>
              <DataTable
                mobileCards
                bare
                className="mt-3"
                label={t('stockSummary')}
                minWidth={680}
                keyExtractor={(row) => row.id}
                onRowClick={stockHref ? () => router.push(stockHref) : undefined}
                data={stockCounts}
                columns={[
                  { key: 'product', header: t('product'), sticky: true, render: (row) => <ProductNameCell name={row.product_name ?? ''} names={productNames.get(row.product_id)} fallback={row.product_id} nameClassName="font-medium" /> },
                  { key: 'sold', header: t('sold'), align: 'right', render: (row) => formatNumber(row.sold_quantity) },
                  { key: 'income', header: t('barSales'), align: 'right', render: (row) => <span className="text-success-600">{formatCurrency(row.bar_income)}</span> },
                  { key: 'cost', header: t('costOfGoodsSold'), align: 'right', render: (row) => <span className="text-danger-600">{formatCurrency(row.bar_cost)}</span> },
                  { key: 'profit', header: t('grossProfit'), align: 'right', render: (row) => <Money amount={row.bar_profit} currency={null} signed className={row.bar_profit >= 0 ? 'font-medium text-success-600' : 'font-medium'} /> },
                ]}
                footer={{
                  product: tc('total'),
                  sold: formatNumber(reportTotals.barUnitsSold),
                  income: <span className="text-success-600">{formatCurrency(reportTotals.barSales)}</span>,
                  cost: <span className="text-danger-600">{formatCurrency(reportTotals.barCost)}</span>,
                  profit: <Money amount={reportTotals.barGrossProfit} currency={null} signed className={reportTotals.barGrossProfit >= 0 ? 'text-success-600' : undefined} />,
                }}
              />
            </Card>
          )}

          {expenses.length > 0 && (
            <Card>
              <SectionHeading size="sm" title={t('expensesList')} />
              <ul className="mt-3 divide-y divide-gray-100">
                {expenses.map((e) => (
                  <li key={e.id} className="-mx-2">
                    <TappableSurface chevron={false} onClick={() => setSelectedExpense(e)} className="rounded-lg px-2 py-2 text-sm">
                      <span className="flex items-center gap-3">
                      <CategoryIcon category={e.category} tone={e.payment_source === 'bar' ? 'bar' : 'expense'} size="sm" />
                      <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:justify-between">
                        <span className="text-gray-600">
                          {expenseLabel(e.category)}
                          {e.comment ? ` · ${e.comment}` : ''}
                        </span>
                        <span className="font-medium text-danger-600"><Money amount={e.amount} /></span>
                      </span>
                      <ChevronRight size={15} aria-hidden="true" className="shrink-0 text-gray-300" />
                      </span>
                    </TappableSurface>
                  </li>
                ))}
                <li className="flex flex-col gap-1 pt-3 text-sm font-semibold sm:flex-row sm:justify-between">
                  <span>{t('gameClubExpenses')}</span>
                  <span className="text-danger-600"><Money amount={reportTotals.gameClubExpenses} /></span>
                </li>
                <li className="flex flex-col gap-1 pt-1 text-sm font-semibold sm:flex-row sm:justify-between">
                  <span>{t('barExpenses')}</span>
                  <span className="text-danger-600"><Money amount={reportTotals.barExpenses} /></span>
                </li>
              </ul>
            </Card>
          )}
        </div>
      )}

      <Modal open={Boolean(selectedExpense)} onClose={() => setSelectedExpense(null)} title={t('expenseDetails')}>
        {selectedExpense && (
          <PaymentDetails row={selectedExpense} labelFor={expenseLabel} locale={locale} currency={currency} />
        )}
      </Modal>
      {toastElement}
    </div>
  );
}
