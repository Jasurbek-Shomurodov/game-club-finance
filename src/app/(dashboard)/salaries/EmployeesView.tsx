'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { ChevronRight, History, Pencil, Power, Trash2, UserPlus, Users } from 'lucide-react';
import { SIDE_ICONS } from '@/components/sideIcons';
import { employeeSalaryHref } from '@/lib/detailLinks';
import {
  Avatar,
  Badge,
  Button,
  ButtonLink,
  Card,
  Disclosure,
  EmployeeCardGridSkeleton,
  EmptyState,
  IconButton,
  IconChip,
  Modal,
  SectionHeading,
  TappableSurface,
  toneClasses,
  type Tone,
} from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { formatPercentShare } from '@/components/charts/chartFormat';
import type { SalaryEmployee } from '@/lib/calculations/salaries';
import { salaryEmployeeFigures, type SalaryEmployeeFigures } from '@/lib/calculations/salaryOverview';
import { formatCurrency, formatDateOnly, formatYearMonth } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import { useSalaryText, type EmployeeRateSummary, type SavingTarget } from './shared';

/** Payment source tone (tone.ts), as on Owner Profit: the game club blue, the bar orange. */
const PAYMENT_SOURCES: Record<'game_club' | 'bar', { icon: typeof SIDE_ICONS.bar; tone: Tone }> = {
  game_club: { icon: SIDE_ICONS.gameClub, tone: 'club' },
  bar: { icon: SIDE_ICONS.bar, tone: 'bar' },
};

export interface EmployeesViewProps {
  employees: SalaryEmployee[];
  summaries: Map<string, EmployeeRateSummary>;
  /** The club's current business month (yyyy-MM): the card's figures are this month's. */
  month: string;
  /**
   * Each employee's salary figures from the salary overview: this month's earnings, paid by
   * source, advances and repayments from salary, the balances, and what they owe on loans (209)
   * and bar shortages (215), which is not part of the salary balance.
   */
  figures: Record<string, SalaryEmployeeFigures>;
  /** What deactivated staff are still owed together (the overview's `club.inactiveDue`). */
  inactiveDue: number;
  loading: boolean;
  loadError: boolean;
  isOwner: boolean;
  savingTarget: SavingTarget | null;
  onEdit: (employee: SalaryEmployee) => void;
  onSetActive: (employee: SalaryEmployee, active: boolean) => void;
  onDelete: (employee: SalaryEmployee) => void;
}

/** Employee cards: active and upcoming staff first, deactivated staff collapsed below. */
export function EmployeesView({ employees, summaries, inactiveDue, loading, loadError, ...cardProps }: EmployeesViewProps) {
  const t = useTranslations('salaries');
  const tc = useTranslations('common');
  if (loading) return <EmployeeCardGridSkeleton />;
  if (loadError) return null;
  if (employees.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={Users}
          title={t('emptyTitle')}
          description={t('emptyDescription')}
          // Employees are added on the operations tab; without this the empty page was a dead end.
          action={cardProps.isOwner ? <ButtonLink variant="primary" href="/salaries/operations" icon={<UserPlus size={16} aria-hidden="true" />}>{t('addEmployee')}</ButtonLink> : undefined}
        />
      </Card>
    );
  }

  const sorted = [...employees].sort((a, b) => a.name.localeCompare(b.name));
  const live = sorted.filter((employee) => summaries.get(employee.id)?.display?.active);
  const inactive = sorted.filter((employee) => !summaries.get(employee.id)?.display?.active);
  const card = (employee: SalaryEmployee) => <EmployeeCard key={employee.id} employee={employee} summary={summaries.get(employee.id)} {...cardProps} />;

  return (
    <>
      {live.length > 0 && <div className="stagger grid gap-5 md:grid-cols-2 xl:grid-cols-3">{live.map(card)}</div>}
      {inactive.length > 0 && (
        <Disclosure
          summary={(
            <>
              {t('deactivatedSection', { count: inactive.length })}
              {inactiveDue > 0 && (
                <span className="font-semibold tabular-nums text-warning-600">
                  {t('deactivatedDue', { amount: `${formatCurrency(inactiveDue)} ${tc('currency')}` })}
                </span>
              )}
            </>
          )}
        >
          <div className="stagger mt-3 grid gap-5 md:grid-cols-2 xl:grid-cols-3">{inactive.map(card)}</div>
        </Disclosure>
      )}
    </>
  );
}

function EmployeeCard({
  employee, summary, month, figures, isOwner, savingTarget, onEdit, onSetActive, onDelete,
}: Omit<EmployeesViewProps, 'employees' | 'summaries' | 'inactiveDue' | 'loading' | 'loadError'> & { employee: SalaryEmployee; summary: EmployeeRateSummary | undefined }) {
  const t = useTranslations('salaries');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const { roleLabel, kpiSummary, currency } = useSalaryText();
  const saving = savingTarget !== null;
  const rate = summary?.display;
  const status = summary?.status ?? 'inactive';
  const upcoming = status === 'upcoming';
  const own = salaryEmployeeFigures({ byEmployee: figures }, employee.id);
  // The card shows this month's money. Whatever earlier months left, owed or
  // advanced, carries into this month, so the balance is the month's closing balance;
  // a "Carried over" row names that part when it is not 0.
  const earnings = own.month.earnings;
  // Under one sum left either way (paying the shown, rounded balance leaves a fraction) reads as settled (0):
  // the label, sign, colour and figure all read the settled value.
  const totalBalance = own.balance;
  const carried = own.month.carriedIn;
  const balance = own.month.closing;
  // What the month alone left (earned − paid) in whole sums: carried + this is the balance (SAL-R82).
  const monthLeft = own.month.left;
  const monthLabel = formatYearMonth(month, locale);
  const balanceLabel = t(balance < 0 ? 'monthAdvance' : 'monthBalance', { month: monthLabel });
  const signed = (value: number) => `${value < 0 ? '−' : ''}${currency(Math.abs(value))}`;
  const paidPercent = earnings.earned > 0 ? Math.round((earnings.paid / earnings.earned) * 100) : 0;
  const paidPercentText = formatPercentShare(paidPercent / 100, locale);
  const [showBalance, setShowBalance] = useState(false);
  const loanLeft = own.loans.outstanding;
  const advanced = own.month.advancesPaid;
  const paidSources = (['game_club', 'bar'] as const).map((source) => ({ source, amount: own.month.paidBySource[source] }));
  const breakdown: [string, string, string?][] = [
    [t('earnedBase'), currency(earnings.base)],
    [t('earnedKpi'), currency(earnings.kpi)],
    ...(earnings.bonus ? [[t('breakdownBonuses'), `+${currency(earnings.bonus)}`] as [string, string]] : []),
    ...(earnings.fine ? [[t('breakdownFines'), `−${currency(earnings.fine)}`, 'text-danger-600'] as [string, string, string]] : []),
  ];

  return (
    <Card as="article" padding="lg">
      <div className="mb-5 flex items-start gap-3">
        <Avatar name={employee.name} size="lg" tint />
        <div className="min-w-0 flex-1">
          <SectionHeading title={employee.name} />
          <div className="mt-0.5 flex items-center gap-1 text-sm text-gray-500">
            <span className="break-words">{roleLabel(employee.job_title)}</span>
            {isOwner && (
              <IconButton
                variant="ghost"
                size="sm"
                label={`${t('editEmployeeTitle')} · ${employee.name}`}
                icon={<Pencil size={15} aria-hidden="true" />}
                disabled={saving}
                onClick={() => onEdit(employee)}
              />
            )}
          </div>
        </div>
        <Badge variant={status === 'upcoming' ? 'info' : status === 'active' ? 'success' : 'neutral'}>{t(status)}</Badge>
      </div>
      <dl className="divide-y divide-gray-100 text-sm">
        {[
          [t(upcoming ? 'startsOn' : 'joined'), formatDateOnly(employee.joined_on, locale)],
          [t(rate?.salary_type ?? 'daily'), currency(Number(rate?.amount ?? 0))],
          // KPI % and its basis on one line; a 0% KPI has no basis to name.
          [t('kpi'), Number(rate?.kpi_percent ?? 0) > 0
            ? `${formatPercentShare(Number(rate?.kpi_percent ?? 0) / 100, locale, 2)} · ${kpiSummary(rate)}`
            : formatPercentShare(0, locale, 2)],
          ...(summary?.deactivatesOn ? [[t('deactivatesOn'), formatDateOnly(summary.deactivatesOn, locale)]] : []),
          ...(summary?.deactivatedFrom ? [[t('deactivatedFrom'), formatDateOnly(summary.deactivatedFrom, locale)]] : []),
          // Earned and Paid sit on the "Paid of earned" bar below, not as rows of their own.
          // What earlier months left (owed, or a negative advance) is part of the balance below, so the
          // card's figures add up on the card (SAL-R80): the modal's row, same value and sign.
          ...(carried !== 0 ? [[t('breakdownCarried'), signed(carried)]] : []),
        ].map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-4 py-1.5">
            <dt className="shrink-0 text-gray-500">{label}</dt>
            <dd className="text-right font-semibold tabular-nums text-gray-900">{value}</dd>
          </div>
        ))}
        {/* What is still owed (loans and bar shortages) sits beside the salary figures, never inside the balance; it opens the employee's page, where the Owes card lists it. */}
        {loanLeft > 0 && (
          <div className="grid grid-cols-[1fr_auto] items-center gap-x-4 py-1.5">
            <dt className="text-gray-500">{t('loanOutstanding')}</dt>
            <dd className="text-right font-semibold tabular-nums">
              <Link href={employeeSalaryHref(employee.id)} className="inline-flex items-center gap-1 rounded text-warning-600 hover:underline">
                {currency(loanLeft)}<ChevronRight size={14} aria-hidden="true" />
              </Link>
            </dd>
            {/* Shortages charged to the employee (215) say so; a loan alone needs no split. */}
            {own.debt.shortages > 0 && (
              <dd className="col-span-2 mt-0.5 text-right text-xs tabular-nums text-gray-500">
                {t('owesSplit', { loans: currency(own.debt.loans), shortages: currency(own.debt.shortages) })}
              </dd>
            )}
          </div>
        )}
      </dl>
      {earnings.earned > 0 && (
        <div className="border-t border-gray-100 py-2.5">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="text-gray-500">{t('paidOfEarned')}</span>
            <span className="text-right tabular-nums text-gray-500">
              {formatCurrency(earnings.paid)} / {currency(earnings.earned)}
              <span className="ml-2 font-semibold text-gray-700">{paidPercentText}</span>
            </span>
          </div>
          <div
            role="img"
            aria-label={`${t('paidOfEarned')}: ${paidPercentText}`}
            className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-gray-100"
          >
            <div
              className={cn('grow-x h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none', paidPercent >= 100 ? 'bg-success-500' : 'bg-primary-500')}
              style={{ width: `${Math.min(100, paidPercent)}%` }}
            />
          </div>
        </div>
      )}
      <div className="border-t border-gray-100 pt-3 text-sm">
        <TappableSurface onClick={() => setShowBalance(true)} chevron={false} className="rounded-lg py-1">
          <span className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1 text-gray-500">{balanceLabel}<ChevronRight size={14} aria-hidden="true" /><span className="sr-only">{t('balanceDetailsHint', { label: balanceLabel })}</span></span>
            <span className={cn('text-right text-xl font-bold tracking-tight tabular-nums', balance > 0 ? 'text-warning-600' : 'text-gray-950')}>
              {formatCurrency(Math.abs(balance))}
              <span className="ml-1.5 text-sm font-medium tracking-normal text-gray-500">{tc('currency')}</span>
            </span>
          </span>
        </TappableSurface>
      </div>
      <Modal open={showBalance} onClose={() => setShowBalance(false)} title={`${balanceLabel} · ${employee.name}`} size="md">
        <p className="text-sm leading-6 text-gray-700">
          {t(totalBalance < 0 ? 'advanceExplain' : totalBalance > 0 ? 'balanceExplain' : 'settledExplain', { name: employee.name })}
        </p>
        <SectionHeading as="h3" size="sm" title={t('paidBySource')} className="mt-5" />
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {paidSources.map(({ source, amount }) => {
            const { icon: SourceIcon, tone } = PAYMENT_SOURCES[source];
            const share = earnings.paid > 0 ? Math.round((amount / earnings.paid) * 100) : 0;
            return (
              <div key={source} className="min-w-0 rounded-2xl border border-gray-100 bg-gray-50/40 p-4">
                <div className="flex items-center gap-2.5">
                  <IconChip icon={SourceIcon} tone={tone} size="sm" />
                  <p className="text-sm font-semibold text-gray-900">{t(source === 'bar' ? 'poolBar' : 'poolGameClub')}</p>
                </div>
                <p className="mt-3 break-words text-2xl font-bold leading-none tracking-tight tabular-nums text-gray-950">
                  {formatCurrency(amount)}
                  <span className="ml-1.5 text-sm font-medium tracking-normal text-gray-500">{tc('currency')}</span>
                </p>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-gray-200" aria-hidden="true">
                  <div className={cn('grow-x h-full rounded-full', toneClasses[tone].solid)} style={{ width: `${share}%` }} />
                </div>
                <p className="mt-1.5 text-xs text-gray-500">{t('paidShare', { share: formatPercentShare(share / 100, locale) })}</p>
              </div>
            );
          })}
        </div>
        <SectionHeading as="h3" size="sm" title={t('balanceDetails')} className="mt-5" />
        <dl className="mt-1 divide-y divide-gray-100 text-sm">
          {carried !== 0 && (
            <div className="flex items-center justify-between gap-4 py-2">
              <dt className="text-gray-500">{t('breakdownCarried')}</dt>
              <dd className="text-right font-semibold tabular-nums text-gray-900">{signed(carried)}</dd>
            </div>
          )}
          {breakdown.map(([label, value, tone]) => (
            <div key={label} className="flex items-center justify-between gap-4 py-2">
              <dt className="text-gray-500">{label}</dt>
              <dd className={cn('text-right font-semibold tabular-nums text-gray-900', tone)}>{value}</dd>
            </div>
          ))}
          <div className="flex items-center justify-between gap-4 py-2">
            <dt className="font-medium text-gray-700">{t('monthEarned', { month: monthLabel })}</dt>
            <dd className="text-right font-semibold tabular-nums text-gray-950">{currency(earnings.earned)}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2">
            <dt className="text-gray-500">{t('monthPaid', { month: monthLabel })}</dt>
            <dd className="text-right font-semibold tabular-nums text-gray-900">−{currency(earnings.paid)}</dd>
          </div>
          {advanced > 0 && (
            <div className="flex items-center justify-between gap-4 py-2 pl-3 text-xs">
              <dt className="text-gray-500">{t('advancesPaidMonth')}</dt>
              <dd className="text-right font-medium tabular-nums text-gray-700">{currency(advanced)}</dd>
            </div>
          )}
          {own.month.loanRepaidFromSalary > 0 && (
            <div className="flex items-center justify-between gap-4 py-2 pl-3 text-xs">
              <dt className="text-gray-500">{t('loanRepaidSalaryMonth')}</dt>
              <dd className="text-right font-medium tabular-nums text-gray-700">{currency(own.month.loanRepaidFromSalary)}</dd>
            </div>
          )}
          {/* With something carried in, what the month alone left (earned − paid) before the balance, as the record form shows it (SAL-R82). */}
          {carried !== 0 && (
            <div className="flex items-center justify-between gap-4 py-2">
              <dt className="font-medium text-gray-700">{t(monthLeft < 0 ? 'monthLeftAdvance' : 'monthLeft', { month: monthLabel })}</dt>
              <dd className="text-right font-semibold tabular-nums text-gray-950">{signed(monthLeft)}</dd>
            </div>
          )}
          <div className="flex items-center justify-between gap-4 pt-3">
            <dt className="font-semibold text-gray-950">{balanceLabel}</dt>
            <dd className={cn('text-right text-lg font-bold tabular-nums', balance > 0 ? 'text-warning-600' : 'text-gray-950')}>{currency(Math.abs(balance))}</dd>
          </div>
        </dl>
      </Modal>
      <div className="mt-5 flex flex-wrap gap-2">
        <ButtonLink size="sm" href={employeeSalaryHref(employee.id)} icon={<History size={16} aria-hidden="true" />}>{t('history')}</ButtonLink>
        {isOwner && (
          <Button
            variant={rate?.active ? 'dangerOutline' : 'outline'}
            size="sm"
            disabled={saving}
            onClick={() => onSetActive(employee, !rate?.active)}
            icon={<Power size={16} aria-hidden="true" />}
          >
            {t(rate?.active ? 'deactivate' : 'activate')}
          </Button>
        )}
        {isOwner && status === 'inactive' && (
          <Button variant="dangerOutline" size="sm" disabled={saving} onClick={() => onDelete(employee)} icon={<Trash2 size={16} aria-hidden="true" />}>
            {t('delete')}
          </Button>
        )}
      </div>
    </Card>
  );
}
