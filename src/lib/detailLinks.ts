import type { BarBridgeKey } from '@/lib/calculations/barSummary';
import type { BarTillBridgeKey } from '@/lib/calculations/barTillBridge';
import type { MoneyCheck } from '@/lib/calculations/moneyChecks';

/**
 * Links a tapped figure or row opens: the page that lists the records behind it.
 * Each target page reads these query parameters; keep them in step.
 */

export interface DateRange {
  from: string;
  to: string;
}

export type MoneySide = 'game_club' | 'bar';

/** The game club's or the bar's money details (`?from&to`). */
export function moneyDetailsHref(side: MoneySide, range: DateRange): string {
  return `/${side === 'bar' ? 'bar' : 'game-club'}-money-details?${new URLSearchParams({ from: range.from, to: range.to }).toString()}`;
}

/** Reports narrowed to a period and, optionally, a category, the side that paid, or a tab. */
export function reportsHref(range: DateRange, filters: { category?: string; source?: MoneySide | null; view?: string } = {}): string {
  const params = new URLSearchParams({ from: range.from, to: range.to });
  if (filters.view) params.set('view', filters.view);
  if (filters.category) params.set('category', filters.category);
  if (filters.source) params.set('source', filters.source);
  return `/reports?${params.toString()}`;
}

/**
 * A range cut off at `through` (the club's business today): a running month
 * opens through today, not through its last day. A range wholly after it
 * becomes that one day.
 */
export function rangeThrough(range: DateRange, through: string): DateRange {
  if (range.to <= through) return range;
  return { from: range.from <= through ? range.from : through, to: through };
}

/** A single day as a range. */
export function dayRange(date: string): DateRange {
  return { from: date, to: date };
}

/** The closing stock count recorded on a day. */
export function closingStockHref(date: string): string {
  return `/closing-stock?date=${encodeURIComponent(date)}`;
}

/**
 * That day's bar write-offs on Reports' Write-offs tab (owner only). The
 * Write-offs page takes no date, so a shortage charge links here; the tab
 * shows each shortage's charge status and who it is charged to, read-only.
 */
export function writeOffsDayHref(date: string): string {
  return reportsHref(dayRange(date), { view: 'writeOffs' });
}

/** The Write-offs page (Bar): today's write-offs and the month ledger, where the owner charges shortages. */
export function writeOffsHref(): string {
  return '/write-offs';
}

/**
 * Where the shortages charged to staff over a period open: the Write-offs page
 * when the period lies in the running business month (`currentMonth`,
 * `YYYY-MM`; the page shows only that month), otherwise that period's
 * write-offs on Reports, which show the same charges read-only for the owner
 * only (REP-R85); for anyone else a past period has nowhere to open.
 */
export function chargedToStaffHref(range: DateRange, currentMonth: string, owner: boolean): string | undefined {
  if (range.from.slice(0, 7) === currentMonth && range.to.slice(0, 7) === currentMonth) return writeOffsHref();
  return owner ? reportsHref(range, { view: 'writeOffs' }) : undefined;
}

/** The daily report for a day. */
export function dailyReportHref(date: string): string {
  return `/daily-report?date=${encodeURIComponent(date)}`;
}

/** The monthly report for a month (`YYYY-MM`). */
export function monthlyReportHref(month: string): string {
  return `/monthly-report?${new URLSearchParams({ month }).toString()}`;
}

/**
 * Where a Reports section tab (`SECTION_TABS.reports`) leads for a period, so
 * every tab opens on the period already picked: Reports' own views and
 * Collected take the range, the day report its last day, the month report
 * that day's month. Any other tab keeps its own address.
 */
export function reportsTabHref(tabHref: string, range: DateRange): string {
  if (tabHref === '/reports') return reportsHref(range);
  if (tabHref.startsWith('/reports?')) {
    const view = new URLSearchParams(tabHref.slice('/reports?'.length)).get('view');
    return reportsHref(range, view ? { view } : {});
  }
  if (tabHref === '/collected') return collectedHref(range);
  if (tabHref === '/daily-report') return dailyReportHref(range.to);
  if (tabHref === '/monthly-report') return monthlyReportHref(range.to.slice(0, 7));
  return tabHref;
}

/** One employee's salary page: their months, payments and balance. */
export function employeeSalaryHref(employeeId: string): string {
  return `/salaries/employees/${encodeURIComponent(employeeId)}`;
}

/** The club-wide salary history, where every payment, advance and loan is listed and deleted. */
export function salaryHistoryHref(): string {
  return '/salaries/history';
}

/** The purchase form opened on a product, with the units still missing filled in. */
export function stockPurchaseHref(product: { id: string; shortfall?: number }): string {
  const params = new URLSearchParams({ product: product.id });
  if (product.shortfall && product.shortfall > 0) params.set('quantity', String(Math.ceil(product.shortfall)));
  return `/stock-purchase?${params.toString()}`;
}

/** Purchases recorded on one day, in the purchase history below the form. */
export function purchaseHistoryHref(day: string): string {
  return `/stock-purchase?${new URLSearchParams({ period: 'day', day }).toString()}`;
}

/** Purchases recorded in a period, in the purchase history below the form. */
export function purchaseHistoryRangeHref(range: DateRange): string {
  return `/stock-purchase?${new URLSearchParams({ period: 'range', from: range.from, to: range.to }).toString()}`;
}

/**
 * What each line of the bar's bridge from profit to money left opens
 * (`buildBarSummary`'s `bridge`), for a period: profit its month's Financial
 * Analysis (only when the period is within one month), the stock line the
 * period's purchases, shortages charged to staff the Write-offs page in the
 * running business month (`currentMonth`) or the period's write-offs on
 * Reports for the owner (`chargedToStaffHref`), shortages repaid from salary
 * the salary history, the
 * reserve-paid expenses Reports' bar expenses, the
 * reserve line the reserve's ledger, collected money its ledger, and money left
 * the bar money details. A line whose page the member may not open
 * (`canOpen(path)`) stays plain; so does money left with `moneyLeft: false` (on
 * the bar money details page itself).
 */
export function barBridgeLinks(
  range: DateRange,
  canOpen: (path: string) => boolean,
  { moneyLeft = true, currentMonth = '', owner = false }: { moneyLeft?: boolean; currentMonth?: string; owner?: boolean } = {},
): Partial<Record<BarBridgeKey, string>> {
  const purchases = purchaseHistoryRangeHref(range);
  const candidates: Partial<Record<BarBridgeKey, string>> = {
    profit: range.from.slice(0, 7) === range.to.slice(0, 7) ? financialAnalysisHref(range.from.slice(0, 7)) : undefined,
    stockNotSold: purchases,
    soldFromEarlierStock: purchases,
    chargedToStaff: chargedToStaffHref(range, currentMonth, owner),
    salaryRepaidShortages: salaryHistoryHref(),
    reservePaidExpenses: reportsHref(range, { category: 'expense', source: 'bar' }),
    collectedPaid: collectedHref(range),
    reserveNet: reserveHistoryHref(),
    moneyLeft: moneyLeft ? moneyDetailsHref('bar', range) : undefined,
  };
  return Object.fromEntries(
    Object.entries(candidates).filter(([, href]) => href && canOpen(href.split('?')[0])),
  ) as Partial<Record<BarBridgeKey, string>>;
}

/**
 * What each line of the bridge from a period's bar left to the till now opens
 * (`buildBarTillBridge`): the period's bar left its bar money details (unless
 * `periodLeft: false`, on that page itself), what collected money paid and what
 * was collected the collected money ledger of the period, the owner's
 * withdrawals Owner Profit and the money carried over its history tab, where
 * the move is listed. What was in the till before, the till now, the
 * period before the till began, what moved after the period, "other" and
 * "other money taken" stay plain; so does a line whose page the member may not
 * open (`canOpen(path)`). A member who cannot open Owner Profit sees the
 * withdrawals folded (`foldOwnerWithdrawals`).
 */
export function barTillBridgeLinks(
  range: DateRange,
  { canOpen, periodLeft = true }: { canOpen: (path: string) => boolean; periodLeft?: boolean },
): Partial<Record<BarTillBridgeKey, string>> {
  const collected = collectedHref(range);
  const candidates: Partial<Record<BarTillBridgeKey, string>> = {
    periodLeft: periodLeft ? moneyDetailsHref('bar', range) : undefined,
    collectedPaid: collected,
    collected,
    withdrawals: ownerProfitHref(),
    carriedOver: ownerProfitHistoryHref(),
  };
  return Object.fromEntries(
    Object.entries(candidates).filter(([, href]) => href && canOpen(href.split('?')[0])),
  ) as Partial<Record<BarTillBridgeKey, string>>;
}

/** The tiles of the Collected page's bar card that open another page. */
export type BarPeriodLinkKey = 'sales' | 'purchases' | 'expenses' | 'tillNow';

/**
 * What the figures of the Collected page's "Bar for {period}" card open: the
 * bar's sales and stock bought its money details for the period, its expenses
 * Reports narrowed to them, the till now Reports, where its breakdown lives.
 * What the collector took stays on the page (its own ledger). A figure whose
 * page the member may not open (`canOpen(path)`) stays plain.
 */
export function barPeriodLinks(range: DateRange, canOpen: (path: string) => boolean): Partial<Record<BarPeriodLinkKey, string>> {
  const details = moneyDetailsHref('bar', range);
  const candidates: Record<BarPeriodLinkKey, string> = {
    sales: details,
    purchases: details,
    expenses: reportsHref(range, { category: 'expense', source: 'bar' }),
    tillNow: reportsHref(range),
  };
  return Object.fromEntries(
    Object.entries(candidates).filter(([, href]) => canOpen(href.split('?')[0])),
  ) as Partial<Record<BarPeriodLinkKey, string>>;
}

/** Financial Analysis for a month (`YYYY-MM`). */
export function financialAnalysisHref(month: string): string {
  return `/financial-analysis?${new URLSearchParams({ month }).toString()}`;
}

/**
 * Collected money (169): what the collector holds now, and the collections and
 * their running ledger over a period (`?from&to`, this business month without one).
 */
export function collectedHref(range?: DateRange): string {
  return range ? `/collected?${new URLSearchParams({ from: range.from, to: range.to }).toString()}` : '/collected';
}

/** The owner reserve's overview: its UZS and USD accounts, with the dollars' rates. */
export function reserveHref(): string {
  return '/reserve';
}

/** The owner reserve's own ledger. */
export function reserveHistoryHref(): string {
  return '/reserve?view=history';
}

/** The product list with each product's stock. */
export function productsHref(): string {
  return '/products';
}

/**
 * Customer debts. A range opens the debts added in it (`?from&to`, paid or not);
 * `asOf` opens the debts that were open at the end of that day (`?asOf`).
 */
export function debtsHref(filter?: DateRange | { asOf: string }): string {
  if (!filter) return '/debts';
  const params = 'asOf' in filter
    ? new URLSearchParams({ asOf: filter.asOf })
    : new URLSearchParams({ from: filter.from, to: filter.to });
  return `/debts?${params.toString()}`;
}

/** Owner Profit: what the owner withdrew each month and what is left to take. */
export function ownerProfitHref(): string {
  return '/money-taken';
}

/** Owner Profit's history tab: every month's withdrawals, carryovers, reserve entries, investments and shortages. */
export function ownerProfitHistoryHref(): string {
  return '/money-taken/history';
}

/** Cash shortages live on Owner Profit, beside the money they were taken from. */
export function cashShortagesHref(): string {
  return ownerProfitHref();
}

/**
 * Where a money check opens: the records behind it, on a page the member may
 * open; otherwise nothing. Owner Profit lists shortages only for the owner and
 * only for the current business month, so any other shortage check opens its
 * shortage expenses in Reports.
 */
export function moneyCheckHref(check: MoneyCheck, access: {
  canOpen: (path: string) => boolean;
  isOwner: boolean;
  /** The club's current business month, `YYYY-MM`. */
  businessMonth: string;
}): string | undefined {
  const expenses = (category: string) => (access.canOpen('/reports')
    ? reportsHref(check.range, { category: `expense:${category}`, source: check.side })
    : undefined);
  switch (check.kind) {
    case 'duplicate_expense':
    case 'category_spike':
      return check.category ? expenses(check.category) : undefined;
    case 'low_income_day':
      return check.date && access.canOpen('/daily-report') ? dailyReportHref(check.date) : undefined;
    case 'repeated_shortage':
      return access.isOwner && access.canOpen('/money-taken') && check.range.to.slice(0, 7) === access.businessMonth
        ? cashShortagesHref()
        : expenses('shortage');
  }
}

/** Where a money-details line opens: the closing count for bar sales and purchases, otherwise that day in Reports. */
export function moneyDetailLineHref(
  side: MoneySide,
  date: string,
  line: { kind: 'purchase' } | { kind: 'expense'; category: string } | { kind: 'reserve' } | { kind: 'collected'; key: string },
): string {
  if (line.kind === 'purchase') return closingStockHref(date);
  // Money moved into the owner reserve is listed in the reserve's own history.
  if (line.kind === 'reserve') return reserveHistoryHref();
  if (line.kind === 'expense') return reportsHref(dayRange(date), { category: `expense:${line.category}`, source: side });
  if (line.key === 'barSales') return closingStockHref(date);
  return reportsHref(dayRange(date), { category: line.key === 'debtPayments' ? 'debt_payment' : 'income' });
}
