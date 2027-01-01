'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { IntentLink as Link } from '@/components/PresentationFoundation/IntentLink';
import { ChevronRight, Trash2, Users } from 'lucide-react';
import {
  Badge,
  type BadgeVariant,
  Button,
  ButtonLink,
  Card,
  DataTable,
  DetailHero,
  DetailList,
  EmptyState,
  IconButton,
  Modal,
  Money,
  SectionHeading,
  TappableSurface,
} from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { buildSalaryCalendar, shiftYearMonth } from '@/lib/calculations/salaryCalendar';
import { canDeleteSalaryRate, countsAsSalaryPaid, isEmployeeLoan, isSalaryAdvance, isShortageCharge, rateInForce, type SalaryEmployee, type SalaryEntry, type SalaryRate } from '@/lib/calculations/salaries';
import { salaryBasePayOn, type SalaryEmployeeFigures, type SalaryHistoryFigures } from '@/lib/calculations/salaryOverview';
import { formatCurrency, formatDateOnly, formatDateTime, formatYearMonth } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import { dayRange, employeeSalaryHref, reportsHref } from '@/lib/detailLinks';
import { salaryEntryMoneySource } from '@/lib/salaryPaidFrom';
import { formatPercentShare } from '@/components/charts/chartFormat';
import { useClub } from '@/components/layout/DashboardShell';
import { SalaryCalendar } from './SalaryCalendar';
import { ShortageChargeEntryDetails } from './ShortageChargeEntryDetails';
import { SalaryHistoryBodySkeleton } from './SalariesSkeleton';
import { useSalaryText, type DeletionTarget, type HistoryKindFilter } from './shared';
import { scrollBehavior } from '@/lib/scroll';

/**
 * The shared status mapping (DESIGN.md, statuses): paid and repaid green, a
 * bonus (like a KPI row) informational teal, a fine red, an absence grey.
 */
/** A bar shortage charged to the employee (215) is owed back like a loan: yellow, as "Owes" is. */
const ENTRY_BADGE: Record<SalaryEntry['kind'], BadgeVariant> = { payment: 'success', bonus: 'info', fine: 'danger', absence: 'neutral', loan_repayment: 'success', shortage_charge: 'warning' };
/** A loan (migration 209) is a payment with its own colour: money lent, not salary, and owed back (yellow, as "Owes" is). */
const LOAN_BADGE: BadgeVariant = 'warning';
/** An advance is a payment made before it was earned: purple, as in the calendar, so it never reads as an ordinary payment. */
const ADVANCE_BADGE: BadgeVariant = 'purple';
const entryBadge = (entry: Pick<SalaryEntry, 'kind' | 'is_loan' | 'is_advance'>): BadgeVariant => (
  isEmployeeLoan(entry) ? LOAN_BADGE : isSalaryAdvance(entry) ? ADVANCE_BADGE : ENTRY_BADGE[entry.kind]
);
/**
 * Which entries a switched-on headline card keeps: Paid is everything that
 * counts as salary paid, Owes is loans, bar shortages charged to staff (215)
 * and their repayments.
 */
const matchesKind = (entry: SalaryEntry, kind: HistoryKindFilter) => (kind === 'loan'
  ? isEmployeeLoan(entry) || isShortageCharge(entry) || entry.kind === 'loan_repayment'
  : kind === 'payment' ? countsAsSalaryPaid(entry) : entry.kind === kind);

export interface HistoryViewProps {
  /** Requested employee id from the route; without it the history covers the whole club. */
  employeeId?: string;
  historyEmployee: SalaryEmployee | undefined;
  employees: SalaryEmployee[];
  rates: SalaryRate[];
  entries: SalaryEntry[];
  /** Who deleted each deleted rate or entry, by user id. */
  deleterNames: Record<string, string>;
  /** The history's figures from the salary overview: its months with running balances and KPI by day. */
  history: SalaryHistoryFigures;
  /** Each employee's figures from the salary overview (their months, for the KPI rows). */
  figures: Record<string, SalaryEmployeeFigures>;
  loading: boolean;
  loadError: boolean;
  /** Only the owner deletes payments, bonuses, fines and rates (migration 113). */
  isOwner: boolean;
  saving: boolean;
  /** The club's business date; the calendar opens on its month. */
  today: string;
  /** Narrows the transactions to one kind of entry (a headline card that is switched on). */
  kindFilter?: HistoryKindFilter | null;
  onDelete: (target: DeletionTarget) => void;
}

/** Monthly breakdown, transactions and rate history for one employee or the whole club. */
export function HistoryView({
  employeeId, historyEmployee, employees, rates, entries, deleterNames, history, figures, loading, loadError, isOwner, saving, today, kindFilter = null, onDelete,
}: HistoryViewProps) {
  const t = useTranslations('salaries');
  const tc = useTranslations('common');
  const tp = useTranslations('expenses');
  // Where a payment's money came from (212): the reserve's sums have no method of their own.
  const paidFromLabel = (entry: SalaryEntry) => tp(`paymentSources.${salaryEntryMoneySource(entry)}`);
  const paidWithLabel = (entry: SalaryEntry) => (salaryEntryMoneySource(entry) === 'reserve'
    ? tp('reserveMethods.sums')
    : tc(`paymentMethods.${entry.payment_method}`));
  const { locale } = useAppLocale();
  const { selectedClubId } = useClub();
  const { kpiSummary, currency, entryKindLabel, deleteReasonText } = useSalaryText();
  const [calendarMonth, setCalendarMonth] = useState(() => today.slice(0, 7));
  const [selectedDate, setSelectedDate] = useState('');
  const [openEntryId, setOpenEntryId] = useState<string | null>(null);
  const historyEntries = useMemo(() => entries.filter((e) => !historyEmployee || e.employee_id === historyEmployee.id)
    .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at)), [entries, historyEmployee]);
  const staff = useMemo(() => (historyEmployee ? [historyEmployee] : employees), [historyEmployee, employees]);
  // Each day's base pay, summed over the club in the club-wide history; a raise shows from its effective date.
  const earnedOn = useMemo(() => salaryBasePayOn(staff, rates, entries), [staff, rates, entries]);
  const calendarDays = useMemo(
    () => buildSalaryCalendar(calendarMonth, historyEntries, today, earnedOn, history.kpiByDay),
    [calendarMonth, historyEntries, today, earnedOn, history.kpiByDay],
  );

  if (loading) return <SalaryHistoryBodySkeleton />;
  if (employeeId && !loadError && !historyEmployee) return <Card><EmptyState icon={Users} title={t('employeeNotFound')} /></Card>;
  if (!historyEmployee && (employeeId || loadError)) return null;

  const visibleEntries = historyEntries.filter((e) => (selectedDate ? e.date === selectedDate : e.date.startsWith(calendarMonth)) && (!kindFilter || matchesKind(e, kindFilter)));
  /** A KPI rate as a percentage, keeping its fraction (2.5%). */
  const percent = (value: number | string) => formatPercentShare(Number(value) / 100, locale, 2);
  // KPI is earned, not recorded: it has no rows once the list is narrowed to a kind of entry.
  const kpiRows = kindFilter ? [] : staff.flatMap((employee) => {
    const month = figures[employee.id]?.months.find((row) => row.month === calendarMonth);
    const amount = selectedDate ? month?.kpiByDay[selectedDate] : month?.kpi;
    return amount ? [{ employeeId: employee.id, amount, rate: selectedDate ? rateInForce(rates, employee.id, selectedDate) : undefined }] : [];
  });
  const historyRates = rates.filter((r) => !historyEmployee || r.employee_id === historyEmployee.id)
    .sort((a, b) => b.effective_date.localeCompare(a.effective_date));
  // In the club-wide history each row names its employee.
  const employeePrefix = (id: string) => (historyEmployee ? '' : `${employees.find((e) => e.id === id)?.name ?? ''} · `);
  /** On the all-staff history the name opens that employee's own history. */
  const employeeLink = (id: string) => (historyEmployee ? null : (
    <>
      <Link href={employeeSalaryHref(id)} className="hover:underline">{employees.find((e) => e.id === id)?.name ?? ''}</Link>
      {' · '}
    </>
  ));
  const deleterName = (id?: string | null) => (id ? deleterNames[id] : undefined);
  const entryAmount = (entry: SalaryEntry) => (entry.kind === 'absence' ? t('absenceNoPay') : `${entry.kind === 'bonus' || entry.kind === 'loan_repayment' ? '+' : '−'}${currency(Number(entry.amount))}`);
  const deleteEntry = (entry: SalaryEntry) => onDelete({ id: entry.id, employeeId: entry.employee_id, kind: 'entry', label: `${employeePrefix(entry.employee_id)}${entryKindLabel(entry)} · ${formatDateOnly(entry.date, locale)}${entry.kind === 'absence' ? '' : ` · ${currency(Number(entry.amount))}`}` });
  const openEntry = historyEntries.find((entry) => entry.id === openEntryId) ?? null;

  return (
    <Card as="section" padding="lg">
      <div className="space-y-6">
        {/* The calendar with the rate changes beside it on wide screens, below it on narrow ones. */}
        <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0">
            <SalaryCalendar
              month={calendarMonth}
              days={calendarDays}
              selectedDate={selectedDate}
              maxMonth={today.slice(0, 7)}
              onMonthChange={(delta) => { setCalendarMonth((month) => shiftYearMonth(month, delta)); setSelectedDate(''); }}
              onSelectDate={setSelectedDate}
            />
          </div>
          <aside className="min-w-0 2xl:border-l 2xl:border-gray-200 2xl:pl-6">
            <SectionHeading size="sm" title={t('rateHistory')} className="mb-3" />
            {historyRates.length === 0 && <EmptyState compact bordered title={t('noRates')} />}
            <div className="space-y-2">
              {historyRates.map((rate) => {
                const deletable = canDeleteSalaryRate(rates, rate);
                return (
                  <div className="rounded-xl border border-gray-200 p-3 text-sm" key={rate.id}>
                    {/* The date, badges and delete button share the top row; the details run the card's full width below it. */}
                    <div className="flex items-start gap-2">
                      <div className={cn('flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1', rate.deleted_at && 'opacity-60')}>
                        <span className={cn('font-semibold text-gray-900', rate.deleted_at && 'line-through')}>{employeePrefix(rate.employee_id)}{formatDateOnly(rate.effective_date, locale)}</span>
                        <Badge variant={rate.active ? 'success' : 'neutral'} size="sm">{t(rate.active ? 'active' : 'inactive')}</Badge>
                        {rate.deleted_at && <Badge variant="neutral" size="sm">{t('deleted')}</Badge>}
                      </div>
                      {!rate.deleted_at && isOwner && deletable && (
                        <IconButton
                          variant="danger"
                          size="sm"
                          className="-my-1 shrink-0"
                          label={`${t('delete')}: ${employeePrefix(rate.employee_id)}${formatDateOnly(rate.effective_date, locale)}`}
                          icon={<Trash2 size={16} aria-hidden="true" />}
                          disabled={saving}
                          onClick={() => onDelete({ id: rate.id, employeeId: rate.employee_id, kind: 'rate', label: `${employeePrefix(rate.employee_id)}${formatDateOnly(rate.effective_date, locale)} · ${currency(Number(rate.amount))} · ${percent(rate.kpi_percent)}` })}
                        />
                      )}
                    </div>
                    <div className={cn('min-w-0', rate.deleted_at && 'opacity-60')}>
                      <p className="mt-1 text-gray-600">
                        {t(rate.salary_type)} · <span className="tabular-nums">{currency(Number(rate.amount))}</span>
                      </p>
                      <p className="mt-0.5 text-xs text-gray-500">{t('kpi')}: {percent(rate.kpi_percent)} ({kpiSummary(rate)})</p>
                      {rate.deleted_at && <p className="mt-1 text-xs text-gray-500">{t('deleted')}: {formatDateTime(rate.deleted_at, locale)}</p>}
                      {rate.delete_reason && <p className="mt-0.5 break-words text-xs text-gray-500">{t('deleteReason')}: {deleteReasonText(rate.delete_reason)}</p>}
                      {deleterName(rate.deleted_by) && <p className="mt-0.5 break-words text-xs text-gray-500">{t('deletedBy')}: {deleterName(rate.deleted_by)}</p>}
                      {!rate.deleted_at && isOwner && !deletable && <p className="mt-1.5 text-xs text-gray-500">{t('lastRateHelp')}</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
        </div>
        <div id="salary-transactions">
          <SectionHeading
            size="sm"
            title={t('transactions')}
            description={selectedDate ? formatDateOnly(selectedDate, locale) : formatYearMonth(calendarMonth, locale)}
            badge={kindFilter ? <Badge variant={kindFilter === 'loan' ? LOAN_BADGE : ENTRY_BADGE[kindFilter]} size="sm">{t(kindFilter === 'loan' ? 'debtsFilter' : kindFilter)}</Badge> : undefined}
            action={selectedDate ? <Button variant="secondary" size="sm" onClick={() => setSelectedDate('')}>{t('calendarWholeMonth')}</Button> : undefined}
            className="mb-3"
          />
          <div className="space-y-2">
            {kpiRows.map(({ employeeId: id, amount, rate }) => (
              <div key={`kpi-${id}`} className="flex items-start gap-3 rounded-xl border border-gray-200 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="info" size="sm">{t('kpi')}</Badge>
                    <span className="font-semibold text-gray-900">{employeeLink(id)}{selectedDate ? formatDateOnly(selectedDate, locale) : formatYearMonth(calendarMonth, locale)}</span>
                  </div>
                  <p className="mt-1 text-xs text-gray-500">{t(selectedDate ? 'calendarKpiDay' : 'calendarKpiMonth')}{rate ? ` · ${percent(rate.kpi_percent)} (${kpiSummary(rate)})` : ''}</p>
                </div>
                <strong className="shrink-0 whitespace-nowrap tabular-nums text-success-700">+{currency(amount)}</strong>
              </div>
            ))}
            {visibleEntries.map((entry) => (
              // The row opens the entry's details; the trash button beside it deletes after a confirmation.
              <div key={entry.id} className={cn('flex items-start gap-2 rounded-xl border border-gray-200 p-3 text-sm', entry.deleted_at && 'opacity-60')}>
                <TappableSurface onClick={() => setOpenEntryId(entry.id)} chevron={false} className="min-w-0 flex-1 rounded-lg">
                  <span className="flex items-start gap-3">
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <Badge variant={entryBadge(entry)} size="sm">{entryKindLabel(entry)}</Badge>
                        <span className="font-semibold text-gray-900">{employeePrefix(entry.employee_id)}{formatDateOnly(entry.date, locale)}</span>
                      </span>
                      {entry.payment_method && (
                        <span className="mt-1 block text-xs text-gray-500">
                          {paidWithLabel(entry)} · {paidFromLabel(entry)}
                        </span>
                      )}
                      {entry.loan_repaid_from && <span className="mt-1 block text-xs text-gray-500">{t(`loanRepaidFrom.${entry.loan_repaid_from}`)}</span>}
                      {/* The part that paid back bar shortages is salary with no cash (SAL-R83). */}
                      {!entry.deleted_at && (history.shortageRepaidByEntry[entry.id] ?? 0) > 0 && (
                        <span className="mt-1 block text-xs text-gray-500">{t('repaidShortagesPart', { amount: currency(history.shortageRepaidByEntry[entry.id]) })}</span>
                      )}
                      {entry.comment && <span className="mt-1.5 block hyphens-auto whitespace-pre-line break-words text-gray-600">{entry.comment}</span>}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <strong className={cn('whitespace-nowrap tabular-nums', entry.kind === 'bonus' ? 'text-primary-700' : entry.kind === 'fine' ? 'text-danger-600' : 'text-gray-900')}>{entryAmount(entry)}</strong>
                      {entry.deleted_at && <Badge variant="neutral" size="sm">{t('deleted')} · {formatDateTime(entry.deleted_at, locale)}</Badge>}
                    </span>
                    <ChevronRight size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-gray-400" />
                  </span>
                </TappableSurface>
                {!entry.deleted_at && isOwner ? (
                  <IconButton
                    variant="danger"
                    size="sm"
                    className="shrink-0"
                    label={`${t('delete')}: ${employeePrefix(entry.employee_id)}${entryKindLabel(entry)} · ${formatDateOnly(entry.date, locale)}`}
                    icon={<Trash2 size={16} aria-hidden="true" />}
                    disabled={saving}
                    onClick={() => deleteEntry(entry)}
                  />
                ) : null}
              </div>
            ))}
            {visibleEntries.length === 0 && kpiRows.length === 0 && <EmptyState compact bordered title={t('noTransactions')} />}
          </div>
        </div>
        <div>
          <SectionHeading size="sm" title={t('monthlyBreakdown')} description={t('estimateHelp')} className="mb-3" />
          <DataTable
            mobileCards
            bare
            dense
            label={t('monthlyBreakdown')}
            minWidth={640}
            keyExtractor={(month) => month.month}
            onRowClick={(month) => {
              setCalendarMonth(month.month);
              setSelectedDate('');
              document.getElementById('salary-transactions')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
            }}
            // Every month carries what earlier months left, owed or advanced, one employee's
            // and the club-wide table alike (user's rule, 10 December 2026).
            data={[...history.running].reverse()}
            columns={[
              { key: 'month', header: t('month'), render: (month) => formatYearMonth(month.month, locale) },
              { key: 'base', header: t('base'), align: 'right', render: (month) => formatCurrency(month.base) },
              { key: 'kpi', header: t('kpi'), align: 'right', render: (month) => formatCurrency(month.kpi) },
              { key: 'bonus', header: t('bonus'), align: 'right', render: (month) => formatCurrency(month.bonus) },
              { key: 'fine', header: t('fine'), align: 'right', render: (month) => formatCurrency(month.fine) },
              { key: 'payment', header: t('payment'), align: 'right', render: (month) => formatCurrency(month.paid) },
              { key: 'balance', header: t('balance'), align: 'right', render: (month) => <Money amount={month.closing} currency={null} signed className="font-semibold" /> },
            ]}
          />
        </div>
      </div>

      {openEntry ? (
        <Modal
          open
          onClose={() => setOpenEntryId(null)}
          size="md"
          title={entryKindLabel(openEntry)}
          footer={(
            <div className="flex w-full items-center justify-between gap-3">
              {!openEntry.deleted_at && isOwner ? (
                <Button
                  variant="danger"
                  icon={<Trash2 size={16} aria-hidden="true" />}
                  disabled={saving}
                  onClick={() => {
                    setOpenEntryId(null);
                    deleteEntry(openEntry);
                  }}
                >
                  {t('delete')}
                </Button>
              ) : <span />}
              <Button variant="secondary" onClick={() => setOpenEntryId(null)}>{tc('close')}</Button>
            </div>
          )}
        >
          <DetailHero
            badge={<Badge variant={entryBadge(openEntry)} size="sm">{entryKindLabel(openEntry)}</Badge>}
            title={employees.find((e) => e.id === openEntry.employee_id)?.name ?? t('employee')}
            subtitle={formatDateOnly(openEntry.date, locale)}
            amount={entryAmount(openEntry)}
            tone={openEntry.kind === 'fine' ? 'danger' : openEntry.kind === 'bonus' ? 'primary' : 'neutral'}
          />
          <DetailList
            stack
            className="mt-5"
            items={[
              { label: t('entryType'), value: entryKindLabel(openEntry) },
              { label: t('date'), value: formatDateOnly(openEntry.date, locale) },
              openEntry.payment_method ? { label: tp('paymentMethod'), value: paidWithLabel(openEntry) } : null,
              openEntry.payment_source ? { label: tp('paymentSource'), value: paidFromLabel(openEntry) } : null,
              openEntry.loan_repaid_from ? { label: t('loanRepaidHow'), value: t(`loanRepaidFrom.${openEntry.loan_repaid_from}`) } : null,
              openEntry.comment ? { label: t('comment'), value: <span className="whitespace-pre-line">{openEntry.comment}</span> } : null,
              { label: t('recordedAt'), value: formatDateTime(openEntry.created_at, locale) },
              openEntry.deleted_at ? { label: t('deleted'), value: formatDateTime(openEntry.deleted_at, locale) } : null,
              openEntry.delete_reason ? { label: t('deleteReason'), value: deleteReasonText(openEntry.delete_reason) } : null,
              deleterName(openEntry.deleted_by) ? { label: t('deletedBy'), value: deleterName(openEntry.deleted_by) } : null,
            ]}
          />
          {/* What the charge covers is the owner's (the charge tables are owner-only, 215). */}
          {isShortageCharge(openEntry) && isOwner && selectedClubId ? (
            <ShortageChargeEntryDetails clubId={selectedClubId} salaryEntryId={openEntry.id} />
          ) : null}
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <ButtonLink href={employeeSalaryHref(openEntry.employee_id)} variant="secondary" className="flex-1">{t('openEmployee')}</ButtonLink>
            {openEntry.kind === 'payment' && !openEntry.deleted_at && openEntry.payment_method ? (
              <ButtonLink
                href={reportsHref(dayRange(openEntry.date), { category: 'expense:salary', source: openEntry.payment_source === 'bar' ? 'bar' : 'game_club' })}
                variant="secondary"
                className="flex-1"
              >
                {t('openInReports')}
              </ButtonLink>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </Card>
  );
}
