'use client';

import type { LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { IconChip, Money, TextLink, toneClasses, type Tone } from '@/components/PresentationFoundation';
import { SIDE_ICONS } from '@/components/sideIcons';
import type { DashboardDaySummary } from '@/lib/calculations/dashboardDay';
import { cn } from '@/lib/utils';
import type { EntryPaymentMethod } from '@/types';

/** The order the game club's payment methods are listed in. */
const METHODS = ['cash', 'terminal', 'card'] as const satisfies readonly EntryPaymentMethod[];

interface DayRow {
  key: string;
  label: string;
  /** Null prints "No entry": the side recorded nothing that day. */
  value: number | null;
  /** A total of the rows above it (income, sales, profit). */
  strong?: boolean;
  /** A result: green above zero, red below. */
  result?: boolean;
  /** A part of the row above it (debts paid back inside money received): set in, quieter. */
  part?: boolean;
  /** The records behind the row; without one the row is plain. */
  href?: string;
}

/** One business's day: its icon and name over its rows. */
function SideBlock({ icon, tone, title, rows }: { icon: LucideIcon; tone: Tone; title: string; rows: DayRow[] }) {
  const tch = useTranslations('charts');
  return (
    <section className="min-w-0">
      <h3 className="flex items-center gap-2.5 text-sm font-semibold text-gray-950">
        <IconChip icon={icon} tone={tone} size="sm" />
        {title}
      </h3>
      {/* Rows as in the charts' day details, closer together: only a row with records behind it (money received) is tapped. */}
      <ul className="mt-1.5 divide-y divide-gray-100">
        {rows.map((row) => {
          const resultTone = row.result && row.value ? toneClasses[row.value < 0 ? 'danger' : 'success'].text : undefined;
          return (
            <li key={row.key} className="flex min-h-9 items-center gap-3 py-1.5">
              <span className={cn('min-w-0 flex-1 text-sm', row.strong ? 'font-semibold text-gray-950' : 'text-gray-600', row.part && 'pl-4')}>
                {row.href ? <TextLink href={row.href}>{row.label}</TextLink> : row.label}
              </span>
              <span className={cn('shrink-0 text-sm', row.strong ? 'font-semibold text-gray-950' : 'font-medium text-gray-900', row.part && 'font-normal text-gray-600', resultTone)}>
                {row.value === null
                  ? <span className="font-medium text-gray-500">{tch('noEntry')}</span>
                  : <Money amount={row.value} currencyClassName="text-gray-500" />}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * What a day on the dashboard's trend charts is made of, for the day's details
 * dialog: the game club's income by payment method with its expenses and
 * profit, then the money received that day (debts paid back named inside it,
 * D8), and the bar's sales, cost of goods, expenses and profit. Each business
 * is its own block and the two are never added together. A side with no entry
 * that day says so instead of showing zeros; expenses dated that day and money
 * received still show.
 */
export function DashboardDayDetails({ summary, paymentMethods, links }: {
  summary: DashboardDaySummary;
  /** The club's enabled payment methods; a disabled one still shows when it holds money that day. */
  paymentMethods: readonly EntryPaymentMethod[];
  /**
   * Where the money received and the debts paid back open (the day in Reports), and the shortage
   * lines (write-offs, salary history), for a member who may open them.
   */
  links?: { received?: string; debtsPaidBack?: string; chargedToStaff?: string; salaryRepaidShortages?: string };
}) {
  const t = useTranslations('dashboard');
  const ts = useTranslations('bar.shortages');
  const tc = useTranslations('common');
  const tf = useTranslations('financialAnalysis');
  const tr = useTranslations('dailyReport');
  const { gameClub, bar } = summary;
  const expensesRow = (amount: number): DayRow => ({ key: 'expenses', label: t('expenses'), value: amount });
  // Why profit is not income - cost - expenses (DASH-R53): shortages repaid from salary are salary
  // with no cash, and the bar's goods cost is already net of what shortages charged to staff took.
  const repaidRows = (amount: number): DayRow[] => (amount > 0
    ? [{ key: 'salaryRepaidShortages', label: ts('salaryRepaid'), value: amount, href: links?.salaryRepaidShortages }]
    : []);
  const chargedRows: DayRow[] = bar.chargedToStaff > 0
    ? [{ key: 'chargedToStaff', label: ts('chargedToStaff'), value: -bar.chargedToStaff, part: true, href: links?.chargedToStaff }]
    : [];
  // Money in that day (takings and debts paid back), not income: a debt written is income with no money in (D8).
  const receivedRows: DayRow[] = [
    // Nothing received (a recorded day of debts only) has nothing behind it: the row stays plain.
    { key: 'received', label: t('dayDetails.received'), value: gameClub.received, href: gameClub.received > 0 ? links?.received : undefined },
    ...(gameClub.debtsPaidBack !== 0
      ? [{ key: 'debtsPaidBack', label: t('dayDetails.debtsPaidBack'), value: gameClub.debtsPaidBack, part: true, href: links?.debtsPaidBack }]
      : []),
  ];

  const gameClubRows: DayRow[] = gameClub.recorded
    ? [
      ...METHODS
        .filter((method) => paymentMethods.includes(method) || gameClub[method] !== 0)
        .map((method) => ({ key: method, label: t(method), value: gameClub[method] })),
      ...(gameClub.qr === undefined ? [] : [{ key: 'qr', label: tc('paymentMethods.qr'), value: gameClub.qr }]),
      { key: 'playstation', label: t('playstation'), value: gameClub.playstation },
      ...(gameClub.debtIncome !== 0 ? [{ key: 'newDebts', label: tf('sources.debts'), value: gameClub.debtIncome }] : []),
      { key: 'income', label: t('income'), value: gameClub.income, strong: true },
      expensesRow(gameClub.expenses),
      ...repaidRows(gameClub.salaryRepaidShortages),
      { key: 'profit', label: t('glanceProfit'), value: gameClub.profit, strong: true, result: true },
      ...receivedRows,
    ]
    : [
      { key: 'income', label: t('income'), value: null },
      ...(gameClub.expenses !== 0 ? [expensesRow(gameClub.expenses)] : []),
      ...repaidRows(gameClub.salaryRepaidShortages),
      // A debt paid back on a day with no entry of its own is still money in.
      ...(gameClub.received !== 0 ? receivedRows : []),
    ];

  const barRows: DayRow[] = bar.recorded
    ? [
      { key: 'sales', label: t('dayDetails.sales'), value: bar.sales, strong: true },
      { key: 'costOfGoods', label: tr('costOfGoodsSold'), value: bar.cost },
      ...chargedRows,
      expensesRow(bar.expenses),
      ...repaidRows(bar.salaryRepaidShortages),
      { key: 'profit', label: t('glanceProfit'), value: bar.profit, strong: true, result: true },
    ]
    : [
      { key: 'sales', label: t('dayDetails.sales'), value: null },
      ...(bar.expenses !== 0 ? [expensesRow(bar.expenses)] : []),
      ...repaidRows(bar.salaryRepaidShortages),
    ];

  return (
    <div className="grid gap-5 sm:grid-cols-2 sm:gap-6">
      <SideBlock icon={SIDE_ICONS.gameClub} tone="club" title={t('gameClub')} rows={gameClubRows} />
      <SideBlock icon={SIDE_ICONS.bar} tone="bar" title={t('bar')} rows={barRows} />
    </div>
  );
}
