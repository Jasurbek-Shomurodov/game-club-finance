'use client';

// Route: /daily-cash

import { useCallback, useEffect, useMemo, useRef, useState, type ElementType, type FormEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import {
  Banknote,
  ChevronRight,
  Clock3,
  ReceiptText,
  Trash2,
  TrendingUp,
  TriangleAlert,
} from 'lucide-react';
import { PAYMENT_METHOD_ICONS } from '@/components/paymentMethodIcons';
import { fetchProfileNames } from '@/lib/supabase/profileNames';
import { fetchDailyCashEntry } from '@/lib/repositories/dailyCash';
import { createClient } from '@/lib/supabase/client';
import { calculateFinancialReportTotals, calculateManualIncome } from '@/lib/calculations/dailyReport';
import { canAccessFeature, canAccessPath, canReadFinanceReportSnapshot, canReadFinancialTotals, canReadStockCounts, canSeeDailyCashMonth, canSeeDailyOnlinePayments } from '@/lib/permissions';
import { closingStockHref, dayRange, financialAnalysisHref, rangeThrough, reportsHref, salaryHistoryHref, chargedToStaffHref } from '@/lib/detailLinks';
import { ChargedToStaffRow, SalaryRepaidShortagesRow } from '@/components/bar/ShortageChargeRows';
import { ExpenseModal } from '@/components/expenses/ExpenseModal';
import { CashShortageModal } from '@/components/cash-shortages/CashShortageForm';
import { fetchCashShortages, type ShortageEmployee } from '@/lib/supabase/cashShortages';
import { loadDailyCashSummary, emptyDailyCashSummary, type DailyCashSummary } from '@/lib/supabase/dailyCashSummary';
import { announceActivity } from '@/lib/activityNotices';
import { requestDailyCashDeletion, requestDailyCashUpdate } from '@/lib/dailyCashApi';
import { isInsufficientBalanceError, isPaymentCountInvalidError } from '@/lib/supabase/errors';
import { calculateGameClubIncome } from '@/lib/calculations/dailyCash';
import { qrIncomeOf } from '@/lib/calculations/qrMoney';
import { isQrMissing, isQrShownAsCounted, qrField, qrFieldAmount, qrRefusalOf, type QrRefusal } from '@/lib/qrField';
import { isSaveBusyError, isTerminalTyped, mayHaveTerminalReports, terminalField, terminalFieldAmount, terminalRefusalOf, withReportDay, type TerminalRefusal } from '@/lib/terminalField';
import { canEditEntryForRole, getEditDeadline } from '@/lib/time/editWindow';
import { useClub } from '@/components/layout/DashboardShell';
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  CurrencyInput,
  DatePicker,
  Field,
  InlineAlert,
  LoadErrorAlert,
  Money,
  PageHeader,
  SectionHeading,
  SkeletonStatus,
  StatTile,
  TappableSurface,
  Textarea,
  toneForAmount,
  useConfirm,
  useToast,
} from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { cn, todayIso } from '@/lib/utils';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useClosedMonth } from '@/lib/useClosedMonth';
import { useCollectedDay } from '@/lib/useCollectedDay';
import { isDayCollectedError } from '@/lib/supabase/dailyCashCollections';
import { isMonthClosedError } from '@/lib/supabase/monthCloses';
import { useBusinessRollover } from '@/lib/useBusinessPeriod';
import { useClubQuery } from '@/lib/useClubQuery';
import { formatCurrency, formatCurrencyInput, formatDateOnly, formatDateTime, parseCurrencyInput } from '@/lib/formatters';
import type { DailyCashEntry } from '@/types';
import { DailyCashMonthGlance } from './DailyCashMonthGlance';
import { DailyCashSkeleton } from './DailyCashSkeleton';
import { OnlinePaymentsCount, OnlinePaymentsQuestion } from './OnlinePaymentsCount';
import { OnlinePaymentsCard } from './OnlinePaymentsCard';
import { PAYMENT_GRID, withQrField } from './paymentGrid';
import { QrIncomeField, QrUncountedAlert } from './QrIncomeField';
import { TerminalMissingAlert, TerminalReportField } from './TerminalReportField';
import { useOnlinePaymentsCount } from './useOnlinePaymentsCount';
import { useOnlinePaymentsDay } from './useOnlinePaymentsDay';
import { useTerminalReportDay } from './useTerminalReportDay';
import { scrollBehavior } from '@/lib/scroll';

interface CashFormData {
  date: string;
  cash_income: string;
  terminal_income: string;
  card_income: string;
  playstation_income: string;
  /** Typed, in a club whose QR payments nobody counts; empty is not 0. */
  qr_income: string;
  comment: string;
}

const emptyForm = (date = todayIso()): CashFormData => ({
  date,
  cash_income: '',
  terminal_income: '',
  card_income: '',
  playstation_income: '',
  qr_income: '',
  comment: '',
});

function parseAmount(value: string): number {
  const parsed = parseCurrencyInput(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

function amountToInput(value: number | null | undefined): string {
  return value && value > 0 ? formatCurrencyInput(value) : '';
}

// Day summary tiles: one row from `sm`, as many columns as tiles shown.
const summaryGrid: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 sm:grid-cols-2',
  3: 'grid-cols-1 sm:grid-cols-3',
};

function formatRemaining(ms: number): string {
  const safe = Math.max(0, ms);
  const minutes = Math.floor(safe / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function entryToForm(entry: DailyCashEntry): CashFormData {
  return {
    date: entry.date,
    cash_income: amountToInput(entry.cash_income),
    // Only a typed amount is the form's to change: one of the reports (265) is the entry's own.
    terminal_income: entry.terminal_kind ? '' : amountToInput(entry.terminal_income),
    card_income: amountToInput(entry.card_income),
    playstation_income: amountToInput(entry.playstation_income),
    qr_income: entry.qr_kind === 'manual' ? formatCurrencyInput(Number(entry.qr_income ?? 0)) : '',
    comment: entry.comment ?? '',
  };
}

/** True when the form differs from the saved entry, or holds input for an unsaved day. */
function hasUnsavedChanges(form: CashFormData, entry: DailyCashEntry | null): boolean {
  if (entry) return JSON.stringify(entryToForm(entry)) !== JSON.stringify(form);
  return Boolean(form.cash_income || form.terminal_income || form.card_income || form.playstation_income || form.qr_income || form.comment);
}

interface DailyCashData {
  entry: DailyCashEntry | null;
  createdByName: string;
  financeSummary: DailyCashSummary | null;
  /** The day summary failed to load; the cash form itself stays usable. */
  summaryFailed: boolean;
}

const EMPTY_DAY: DailyCashData = { entry: null, createdByName: '', financeSummary: null, summaryFailed: false };

interface PaymentFieldProps {
  id: string;
  label: string;
  value: string;
  icon: ElementType;
  currency: string;
  disabled: boolean;
  onChange: (value: string) => void;
  /** Below the input. */
  children?: ReactNode;
}

function PaymentField({ id, label, value, icon: Icon, currency, disabled, onChange, children }: PaymentFieldProps) {
  return (
    <Field
      htmlFor={id}
      label={(
        <span className="inline-flex items-center gap-1.5">
          <Icon size={15} className="text-gray-400" aria-hidden="true" />
          {label}
        </span>
      )}
    >
      <CurrencyInput id={id} className="font-semibold" value={value} disabled={disabled} onValueChange={onChange} trailingAddon={currency} />
      {children}
    </Field>
  );
}

export default function DailyCashPage() {
  const t = useTranslations('dailyCash');
  const tc = useTranslations('common');
  const tr = useTranslations('reports');
  const tsh = useTranslations('cashShortages');
  const tb = useTranslations('bar');
  const tg = useTranslations('glance');
  const { selectedClubId, selectedClub, role: currentRole, businessDayStartHour, enabledPaymentMethods, featureAccess } = useClub();
  /** A summary figure opens its details only on a page this member may open. */
  const linkIfAllowed = (href: string) => (currentRole && canAccessPath(currentRole, featureAccess, href.split('?')[0]) ? href : undefined);
  const { locale } = useAppLocale();
  const { showToast, toastElement } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const businessToday = useBusinessToday(businessDayStartHour);
  const [form, setForm] = useState<CashFormData>(() => emptyForm(businessToday));
  const [expenseDialogOpen, setExpenseDialogOpen] = useState(false);
  /** Open shortage dialog with the employees it can name; null while closed. */
  const [shortageDialog, setShortageDialog] = useState<{ employees: ShortageEmployee[] } | null>(null);
  const [shortageOpening, setShortageOpening] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => new Date());
  /** Bumped after every save or delete so the month panel reloads. */
  const [monthVersion, setMonthVersion] = useState(0);
  /** The database's answer about who fills the QR field, from a save it refused. */
  const [qrRefused, setQrRefused] = useState<{ clubId: string; date: string; refusal: QrRefusal } | null>(null);
  /** The same about Terminal. */
  const [terminalRefused, setTerminalRefused] = useState<{ clubId: string; date: string; refusal: TerminalRefusal } | null>(null);
  const canSeeNetProfit = canReadFinancialTotals(currentRole, featureAccess);
  // The snapshot function takes dashboard or reports; Owner Profit alone reads the ledgers (CASH-R09).
  const summaryFromSnapshot = canReadFinanceReportSnapshot(currentRole, featureAccess);
  const canSeeBarSales = canReadStockCounts(currentRole, featureAccess);
  // Month totals are report figures: shown to members who may read reports.
  const canSeeMonth = canSeeDailyCashMonth(currentRole, featureAccess);
  const canSeeOnlinePayments = canSeeDailyOnlinePayments(currentRole, featureAccess);
  /** Bumped by every load that writes the day summary; only the latest may land. */
  const summarySequence = useRef(0);
  // An expense form filled in for one club must never be saved into another.
  useEffect(() => { setExpenseDialogOpen(false); }, [selectedClubId]);
  const isOwner = currentRole === 'owner';
  // Guards against double submit (state updates land a render later) and lets
  // an in-flight save notice that the user switched clubs meanwhile.
  const mutationPending = useRef(false);
  const currentClubId = useRef(selectedClubId);
  /** The date the form shows, for a save that waited: the day can roll over under an open dialog. */
  const currentDate = useRef(form.date);
  useEffect(() => { currentDate.current = form.date; }, [form.date]);

  useEffect(() => {
    if (currentClubId.current === selectedClubId) return;
    currentClubId.current = selectedClubId;
    setForm(emptyForm(businessToday));
    setError('');
  }, [businessToday, selectedClubId]);

  const date = form.date;
  // Terminal filled from the day's online payments (CASH-R54); the save names the count while it is in use.
  const onlinePayments = useOnlinePaymentsCount({
    clubId: selectedClubId,
    date,
    terminal: parseAmount(form.terminal_income),
    fill: (amount) => setField('terminal_income', amountToInput(amount)),
  });
  const { reset: resetCount } = onlinePayments;
  // The same payments to look at (CASH-R61): it writes nothing, and nothing in the form waits for it.
  const onlineDay = useOnlinePaymentsDay(canSeeOnlinePayments ? selectedClubId : null, date);
  const { refresh: refreshOnlineDay } = onlineDay;
  const countNeedsQrField = onlinePayments.nothing?.status === 'qr_field';
  // Opened before the day had its QR field: the field takes the button's place.
  useEffect(() => { if (countNeedsQrField) void refreshOnlineDay(); }, [countNeedsQrField, refreshOnlineDay]);
  // A club that never had a payment group sees none of it; the button needs a group that is linked now (CASH-R70).
  const showOnlinePayments = onlineDay.use !== null && onlineDay.use !== 'none';
  // On a day with the QR field its payments go there, so nothing is counted into Terminal (CASH-R76).
  const mayHaveQrField = Boolean(selectedClub?.qr_income_from && date >= selectedClub.qr_income_from);
  const canCountPayments = onlineDay.use === 'linked';
  // From the club's start date Terminal comes from the approved report photos (CASH-R79); any other club asks nothing.
  const terminalSource = {
    date,
    startsOn: selectedClub?.terminal_reports_from,
    refusal: terminalRefused?.clubId === selectedClubId && terminalRefused.date === date ? terminalRefused.refusal : null,
  };
  const mayHaveReports = mayHaveTerminalReports(terminalSource);
  const reportDay = useTerminalReportDay(mayHaveReports ? selectedClubId : null, date);
  const loadDay = useCallback(async (isCurrent: () => boolean): Promise<DailyCashData> => {
    summarySequence.current++;
    if (!selectedClubId) {
      setForm(emptyForm(date));
      return EMPTY_DAY;
    }

    const supabase = createClient();
    setError('');
    // The summary only feeds the bar/profit tiles: its failure must not
    // block entering the day's cash.
    const summaryPromise = loadDailyCashSummary(supabase, selectedClubId, date, canSeeNetProfit, { snapshot: summaryFromSnapshot })
      .then((summary) => ({ summary, failed: false }), () => ({ summary: null, failed: true }));
    let cashEntry: DailyCashEntry | null;
    try {
      cashEntry = await fetchDailyCashEntry(supabase, selectedClubId, date);
    } catch (fetchError) {
      if (isCurrent()) setForm(emptyForm(date));
      throw fetchError;
    }

    const [summaryResult, profileResult] = await Promise.all([
      summaryPromise,
      cashEntry?.created_by
        ? fetchProfileNames(supabase, [cashEntry.created_by]).then((names) => names.get(cashEntry.created_by!) ?? '', () => '')
        : '',
    ]);
    // The loaded entry replaces the form, and the count that filled it; a superseded load leaves it alone.
    if (isCurrent()) {
      setForm(cashEntry ? entryToForm(cashEntry) : emptyForm(date));
      resetCount();
    }
    return {
      entry: cashEntry,
      // The creator name is informational; an unreadable profile shows none.
      createdByName: profileResult,
      financeSummary: summaryResult.summary,
      summaryFailed: summaryResult.failed,
    };
  }, [canSeeNetProfit, date, resetCount, selectedClubId, summaryFromSnapshot]);
  const day = useClubQuery<DailyCashData>(loadDay, EMPTY_DAY);
  const { loading, error: loadFailed, reload, setData: setDay } = day;
  // A failed load shows no saved entry or summary, even after a silent reload.
  // A photo approved or taken back since it was read changes its Terminal.
  const entry = loadFailed ? null : withReportDay(day.data.entry, reportDay.unread ? null : reportDay.day);
  /** Terminal of the open day when it is not the loaded one any more: the month glance reads again for it. */
  const terminalChange = entry && day.data.entry
    && (entry.terminal_kind !== day.data.entry.terminal_kind || Number(entry.terminal_income) !== Number(day.data.entry.terminal_income))
    ? `:${entry.terminal_kind}:${entry.terminal_income}` : '';
  /** The saved day's income rows in Reports. */
  const savedEntryHref = linkIfAllowed(reportsHref(dayRange(form.date), { category: 'income' }));
  const financeSummary = loadFailed ? null : day.data.financeSummary;
  const { createdByName, summaryFailed } = day.data;

  // The business day rolled over while the page stayed open: an untouched
  // form on the old day moves to the new one; edits are never discarded.
  useBusinessRollover(businessToday, (previousToday, nextToday) => {
    setForm((current) => (
      current.date === previousToday && !hasUnsavedChanges(current, entry) ? emptyForm(nextToday) : current
    ));
  });

  /** Reloads only the bar/profit summary, leaving any unsaved cash input alone. */
  const refreshSummary = useCallback(async (summaryDate: string) => {
    if (!selectedClubId) return;
    const requestId = ++summarySequence.current;
    try {
      const summary = await loadDailyCashSummary(createClient(), selectedClubId, summaryDate, canSeeNetProfit, { snapshot: summaryFromSnapshot });
      if (requestId !== summarySequence.current) return;
      setDay((current) => ({ ...current, financeSummary: summary, summaryFailed: false }));
    } catch {
      if (requestId === summarySequence.current) setDay((current) => ({ ...current, summaryFailed: true }));
    }
  }, [selectedClubId, canSeeNetProfit, setDay, summaryFromSnapshot]);

  // The countdown is only shown to non-owners with a saved entry.
  const showCountdown = Boolean(entry) && !isOwner;
  useEffect(() => {
    if (!showCountdown) return;
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, [showCountdown]);

  function setField(field: keyof CashFormData, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
    setError('');
  }

  const values = useMemo(
    () => ({
      cashIncome: parseAmount(form.cash_income),
      terminalIncome: parseAmount(form.terminal_income),
      cardIncome: parseAmount(form.card_income),
      playstationIncome: parseAmount(form.playstation_income),
    }),
    [form.cash_income, form.terminal_income, form.card_income, form.playstation_income],
  );

  const qr = qrField({
    date,
    startsOn: selectedClub?.qr_income_from,
    entry,
    day: onlineDay.day,
    isUnread: onlineDay.unread || !canSeeOnlinePayments,
    refusal: qrRefused?.clubId === selectedClubId && qrRefused.date === date ? qrRefused.refusal : null,
    hasTyped: form.qr_income !== '',
  });
  const qrTyped = form.qr_income === '' ? null : parseAmount(form.qr_income);
  const terminal = terminalField({ ...terminalSource, entry, day: reportDay.day, isUnread: reportDay.unread });
  const terminalTyped = isTerminalTyped(terminal);
  const terminalAmount = terminalFieldAmount(terminal, values.terminalIncome);
  const total = calculateGameClubIncome({ ...values, terminalIncome: terminalAmount ?? 0, qrIncome: qrFieldAmount(qr, qrTyped) });
  const totals = calculateFinancialReportTotals({ ...(financeSummary ?? emptyDailyCashSummary), manualIncome: total });
  const barSummary = { sales: totals.barSales, profit: totals.barProfit };
  const gameClubProfit = totals.gameClubProfit;
  const editable = entry ? canEditEntryForRole(currentRole, entry.created_at, now) : true;
  // A date whose money was collected is closed to everyone (097).
  const dayClosed = useCollectedDay(selectedClubId, form.date);
  // So is every date of a month an owner closed (278); reopening its closed day would not help.
  const monthClosed = useClosedMonth(selectedClubId, form.date);
  const locked = Boolean(entry && !editable) || dayClosed || monthClosed;
  const deadline = entry ? getEditDeadline(entry.created_at) : null;
  const remainingMs = deadline ? deadline.getTime() - now.getTime() : 0;
  const disabled = loading || saving || locked || loadFailed;
  const isDirty = hasUnsavedChanges(form, entry);

  /** The day may have the QR field by now, and then no count at all: its state is read again. */
  function refuseCount() {
    onlinePayments.refuse();
    void onlineDay.refresh();
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (mutationPending.current || saving || loadFailed || onlinePayments.counting) return;

    if (locked) {
      setError(t('entryLocked'));
      return;
    }

    if (qr.status === 'typed' && qrTyped === null) {
      setError(t('qr.required'));
      return;
    }

    if (!selectedClubId) {
      setError(tc('error'));
      return;
    }

    if (form.date > businessToday) {
      setError(t('futureDateError'));
      return;
    }

    const clubId = selectedClubId;
    mutationPending.current = true;
    setSaving(true);
    setError('');

    try {
      let { terminalIncome } = values;
      // No count fills a Terminal that comes from the reports.
      const counted = terminalTyped ? await onlinePayments.check() : { kind: 'none' as const };
      if (currentClubId.current !== clubId || !counted) return;
      if (counted.kind === 'failed') {
        const { refused, count } = counted;
        if (refused.status === 'qr_field') void onlineDay.refresh();
        setError(refused.status === 'failed' ? t('onlinePayments.recountFailed', { time: formatDateTime(count.countedUntil, locale) })
          : refused.status === 'day_before_open' ? t('onlinePayments.dayBeforeOpen', { date: formatDateOnly(refused.date, locale) })
          : refused.status === 'qr_field' ? t('onlinePayments.invalidQr')
          : refused.status === 'day_before_unclear' ? t('onlinePayments.dayBeforeUnclear', { date: formatDateOnly(refused.date, locale) })
          : t(`onlinePayments.${refused.status === 'locked' ? 'locked' : 'signedOut'}`));
        return;
      }
      if (counted.kind === 'refused') {
        setError(t('onlinePayments.invalid'));
        return;
      }
      if (counted.kind === 'changed') {
        const money = (amount: number) => `${formatCurrency(amount)} ${tc('currency')}`;
        const accepted = await confirm({
          title: t('onlinePayments.changedTitle'),
          description: t('onlinePayments.changedDescription', {
            before: money(onlinePayments.current?.total ?? 0), after: money(counted.count.total), amount: money(counted.amount),
          }),
          confirmLabel: t('saveEntry'),
          tone: 'primary',
        });
        // Declined: nothing is saved and the form stays as it was.
        if (!accepted || currentClubId.current !== clubId) return;
        // The amount is the asked day's; the form shows another one now.
        if (currentDate.current !== date) {
          setError(t('onlinePayments.dayChanged'));
          return;
        }
        onlinePayments.accept(counted.count, counted.amount);
        terminalIncome = counted.amount;
      }
      const paymentCountId = (counted.kind === 'ready' || counted.kind === 'changed') && terminalIncome > 0 ? counted.count.id : undefined;

      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const payload = {
        date,
        club_id: clubId,
        cash_income: values.cashIncome,
        // Of a day of the reports the database takes the amount itself (265).
        ...(terminalTyped ? { terminal_income: terminalIncome } : {}),
        card_income: values.cardIncome,
        playstation_income: values.playstationIncome,
        comment: form.comment.trim() ? form.comment.trim() : null,
        updated_at: new Date().toISOString(),
      };

      let isStillUncounted = false;
      if (entry) {
        // Corrections go through the route so the club group hears about them.
        const { status, code, collectedOn, qrUncounted } = await requestDailyCashUpdate(clubId, entry.id, {
          date,
          cashIncome: values.cashIncome,
          terminalIncome: terminalTyped ? terminalIncome : undefined,
          cardIncome: values.cardIncome,
          playstationIncome: values.playstationIncome,
          comment: payload.comment,
          paymentCountId,
          // Only a typed amount is ever sent: a counted one is the database's own.
          qrIncome: qr.status === 'typed' ? qrTyped ?? undefined : undefined,
        });
        if (currentClubId.current !== clubId) return;
        if (status === 404) {
          // RLS refused the update (edit window closed or no permission).
          // The reload clears the error, so it is set once the reload lands.
          await reload({ silent: true });
          if (currentClubId.current === clubId) setError(t('entryLocked'));
          return;
        }
        if (status !== 200) {
          if (code === 'PAYMENT_COUNT_INVALID') refuseCount();
          setError(code === 'PAYMENT_COUNT_INVALID' ? t('onlinePayments.invalid')
            : code === 'QR_INCOME_REFUSED' ? t('qr.changed')
            : code === 'TERMINAL_REFUSED' ? t('terminalReport.refusedTyped')
            : code === 'BUSY' ? t('terminalReport.busy')
            : code === 'DUPLICATE_DATE' ? t('duplicateEntryError')
            : code === 'MONTH_CLOSED' ? tc('monthClosed')
            : code === 'DAY_COLLECTED' ? tc('dayClosed')
            : code === 'INSUFFICIENT_BALANCE' ? incomeTakenText(collectedOn)
            : status === 401 || status === 403 ? tc('accessDeniedDescription') : t('saveError'));
          return;
        }
        // "Count again" that could not count either is no success, whatever else this save changed.
        isStillUncounted = qrUncounted === true;
      } else {
        const result = await supabase.from('daily_cash_entries').insert({
          ...payload,
          created_by: session?.user?.id ?? null,
          // Named only while a count is in use, so any other save works without the column (239).
          ...(paymentCountId ? { payment_count_id: paymentCountId } : {}),
          // As above: named only where it is typed, so a save works without the column (243).
          ...(qr.status === 'typed' ? { qr_income: qrTyped } : {}),
          // Says only that this page showed the field; the database decides and counts (248).
          ...(isQrShownAsCounted(qr) ? { qr_kind: 'auto' } : {}),
          // The same of Terminal from the reports (265).
          ...(terminalTyped ? {} : { terminal_kind: 'report' }),
        });

        // The user switched clubs while saving: the write went to the club it was
        // made for; do not paint its result over the newly selected club.
        if (currentClubId.current !== clubId) return;

        if (result.error) {
          const refusal = qrRefusalOf(result.error);
          if (refusal) {
            // The club changed since the form was opened: its field follows the database, and what was typed is said, never dropped.
            setQrRefused({ clubId, date, refusal });
            // A day with the field takes no count: Terminal still holds its money, and the next save must not name it.
            if (refusal === 'outdated' && paymentCountId) onlinePayments.refuse();
            if (refusal !== 'required') setForm((current) => (current.date === date ? { ...current, qr_income: '' } : current));
            setError(refusal === 'required' ? t('qr.nowTyped') : refusal === 'outdated' ? t(terminalTyped ? 'onlinePayments.invalidQr' : 'terminalReport.qrOutdated') : t(refusal === 'automatic' ? 'qr.nowCounted' : 'qr.nowOff', { amount: `${formatCurrency(qrTyped ?? 0)} ${tc('currency')}` }));
            void onlineDay.refresh();
            return;
          }
          const refusedTerminal = terminalRefusalOf(result.error);
          if (refusedTerminal) {
            // As with QR. Without its amount Terminal has no count of the online payments either.
            setTerminalRefused({ clubId, date, refusal: refusedTerminal });
            if (refusedTerminal !== 'off') setForm((current) => (current.date === date ? { ...current, terminal_income: '' } : current));
            setError(refusedTerminal === 'outdated' ? t('terminalReport.outdated', { amount: `${formatCurrency(terminalIncome)} ${tc('currency')}` })
              : t(refusedTerminal === 'off' ? 'terminalReport.nowOff' : 'terminalReport.refusedTyped'));
            void reportDay.refresh();
            return;
          }
          if (!terminalTyped && isSaveBusyError(result.error)) {
            setError(t('terminalReport.busy'));
            return;
          }
          if (isPaymentCountInvalidError(result.error)) refuseCount();
          setError(isPaymentCountInvalidError(result.error) ? t('onlinePayments.invalid')
            : result.error.code === '23505' ? t('duplicateEntryError')
            : isMonthClosedError(result.error) ? tc('monthClosed')
            : isDayCollectedError(result.error) ? tc('dayClosed')
            : isInsufficientBalanceError(result.error) ? tc('incomeAlreadySpent') : t('saveError'));
          return;
        }
        // The group's message about the day's online payments; a correction's is sent by its route.
        announceActivity(clubId);
      }

      setQrRefused(null);
      setTerminalRefused(null);
      if (isStillUncounted) showToast(t('qr.stillUncounted'), 'error');
      else showToast(counted.kind === 'typed_over' ? t('onlinePayments.savedWithoutCount') : entry ? t('entryUpdated') : t('entrySaved'));
      setMonthVersion((version) => version + 1);
      void onlineDay.refresh();
      void reportDay.refresh();
      await reload({ silent: true });
    } catch {
      if (currentClubId.current === clubId) setError(t('saveError'));
    } finally {
      mutationPending.current = false;
      setSaving(false);
    }
  }

  /** Why income cannot be lowered or deleted: the day whose collection took it, when that is known. */
  function incomeTakenText(collectedOn?: string) {
    return collectedOn ? tc('incomeAlreadyCollected', { date: formatDateOnly(collectedOn, locale) }) : tc('incomeAlreadySpent');
  }

  async function handleDelete() {
    if (!entry || !isOwner || !selectedClubId || mutationPending.current) return;
    const clubId = selectedClubId;
    const target = entry;
    const confirmed = await confirm({
      title: tc('delete'),
      description: t('deleteConfirmDetailed', {
        date: formatDateOnly(target.date, locale),
        amount: `${formatCurrency(calculateManualIncome(target))} ${tc('currency')}`,
      }),
      confirmLabel: tc('delete'),
    });
    // The dialog can stay open across a club switch; never act on a stale entry.
    if (!confirmed || currentClubId.current !== clubId || mutationPending.current) return;

    mutationPending.current = true;
    setSaving(true);
    setError('');

    try {
      // Through the route, so the club group is told about the deletion.
      const { status, code, collectedOn } = await requestDailyCashDeletion(clubId, target.id);

      if (currentClubId.current !== clubId) return;

      if (status !== 200) {
        setError(code === 'INSUFFICIENT_BALANCE' ? incomeTakenText(collectedOn)
          : code === 'MONTH_CLOSED' ? tc('monthClosed')
          : status === 409 ? tc('dayClosed') : t('deleteError'));
        return;
      }

      showToast(t('entryDeleted'));
      setMonthVersion((version) => version + 1);
      void onlineDay.refresh();
      void reportDay.refresh();
      setDay((current) => ({ ...current, entry: null }));
      setForm(emptyForm(target.date));
      resetCount();
      await reload({ silent: true });
    } catch {
      if (currentClubId.current === clubId) setError(t('deleteError'));
    } finally {
      mutationPending.current = false;
      setSaving(false);
    }
  }

  /** Shortages are owner-only: load who can be held responsible, then open the form. */
  async function openShortageDialog() {
    if (!selectedClubId || shortageOpening) return;
    const clubId = selectedClubId;
    setShortageOpening(true);
    try {
      const data = await fetchCashShortages(createClient(), clubId);
      if (currentClubId.current !== clubId) return;
      if (!data.supported) {
        showToast(tsh('errors.migration_required'), 'error');
        return;
      }
      setShortageDialog({ employees: data.employees.filter((employee) => !employee.hidden) });
    } catch {
      if (currentClubId.current === clubId) showToast(tsh('errors.failed'), 'error');
    } finally {
      setShortageOpening(false);
    }
  }

  /** A calendar day or missing-day chip opens that date, unless the form holds unsaved input. */
  async function selectDate(next: string) {
    if (next === form.date || next > businessToday) return;
    if (isDirty) {
      const discard = await confirm({
        title: tg('dailyCash.unsavedTitle'),
        description: tg('dailyCash.unsavedDescription'),
        confirmLabel: tg('dailyCash.discard'),
      });
      if (!discard) return;
    }
    setField('date', next);
    window.scrollTo({ top: 0, behavior: scrollBehavior() });
  }

  function handleReset() {
    setError('');
    setForm(entry ? entryToForm(entry) : emptyForm(form.date));
    resetCount();
  }

  const header = (
    <PageHeader
      title={t('title')}
      action={(
        <div className="flex flex-wrap gap-2">
          {isOwner && (
            <Button
              variant="outline"
              onClick={() => void openShortageDialog()}
              loading={shortageOpening}
              icon={<TriangleAlert size={18} className="text-danger-500" aria-hidden="true" />}
            >
              {tsh('addButton')}
            </Button>
          )}
          {canAccessFeature(currentRole, featureAccess, 'expenses') && (
            <Button variant="outline" onClick={() => setExpenseDialogOpen(true)} icon={<ReceiptText size={18} aria-hidden="true" />}>
              {tr('registerExpense')}
            </Button>
          )}
          <ButtonLink href="/reports" iconRight={<TrendingUp size={16} className="text-primary-600" aria-hidden="true" />}>
            {t('reports')}
          </ButtonLink>
        </div>
      )}
    />
  );

  if (loading) {
    return (
      <div className="space-y-4">
        {header}
        <SkeletonStatus><DailyCashSkeleton showSummary={canSeeBarSales} showOnlinePayments={showOnlinePayments} showCount={canCountPayments && !mayHaveQrField && !mayHaveReports} showQr={mayHaveQrField} showReports={mayHaveReports} showMonth={canSeeMonth} /></SkeletonStatus>
      </div>
    );
  }

  // A method the club has switched off still shows while the saved entry holds money in it,
  // so the form adds up to what was saved and a save does not quietly drop it.
  const holdsMoney = (amount: number | null | undefined) => Boolean(entry && (amount ?? 0) > 0);
  const paymentCards: Array<{ key: 'cash_income' | 'terminal_income' | 'card_income' | 'playstation_income'; label: string; icon: ElementType; visible: boolean }> = [
    { key: 'cash_income', label: t('cash'), icon: Banknote, visible: enabledPaymentMethods.includes('cash') || holdsMoney(entry?.cash_income) },
    { key: 'terminal_income', label: t('terminal'), icon: PAYMENT_METHOD_ICONS.terminal, visible: enabledPaymentMethods.includes('terminal') || holdsMoney(entry?.terminal_income) || !terminalTyped },
    { key: 'card_income', label: t('card'), icon: PAYMENT_METHOD_ICONS.card, visible: enabledPaymentMethods.includes('card') || holdsMoney(entry?.card_income) },
    { key: 'playstation_income', label: t('playstation'), icon: PAYMENT_METHOD_ICONS.playstation, visible: true },
  ];
  const visiblePaymentCards = paymentCards.filter((card) => card.visible);
  const hasQrField = qr.status !== 'off';
  // With the QR field there is no Count button to send to.
  const shownError = hasQrField && error === t('onlinePayments.invalid') ? t('onlinePayments.invalidQr') : error;
  const fields = hasQrField ? withQrField(visiblePaymentCards) : visiblePaymentCards;
  // Why each profit is not sales - cost - expenses (CASH-R53): shortages charged to staff, and
  // what staff repaid of them from salary (salary, no cash). Amounts only, no names.
  const salaryHref = linkIfAllowed(salaryHistoryHref());
  // Write-offs in the running month, that day's write-offs on Reports (owner) for an earlier one.
  const chargedHref = chargedToStaffHref(dayRange(form.date), businessToday.slice(0, 7), isOwner);
  const barProfitRows = totals.barChargedToStaff > 0 || totals.barSalaryRepaidShortages > 0 ? (
    <>
      <ChargedToStaffRow amount={totals.barChargedToStaff} href={chargedHref ? linkIfAllowed(chargedHref) : undefined} />
      <SalaryRepaidShortagesRow amount={totals.barSalaryRepaidShortages} href={salaryHref} />
    </>
  ) : undefined;
  const gameClubProfitRows = totals.gameClubSalaryRepaidShortages > 0
    ? <SalaryRepaidShortagesRow amount={totals.gameClubSalaryRepaidShortages} href={salaryHref} />
    : undefined;
  const showGameClubProfit = canSeeNetProfit && Boolean(financeSummary);
  const summaryTileCount = 1 + (canSeeNetProfit ? 1 : 0) + (showGameClubProfit ? 1 : 0);

  return (
    <div className="space-y-4">
      {header}

      {loadFailed && (
        <LoadErrorAlert onRetry={() => void reload()}>
          {t('loadError')}
        </LoadErrorAlert>
      )}

      {/* One column at every width: the form, what the day adds up to, its online payments, then the month. */}
      <Card as="form" onSubmit={handleSave} aria-busy={saving || undefined}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="micro-label">{t('date')}</span>
            <div className="w-full max-w-56">
              <DatePicker
                ariaLabel={t('date')}
                value={form.date}
                max={businessToday}
                disabled={saving}
                onChange={(value) => setField('date', value)}
              />
            </div>
          </div>

          {/* The saved day's status lives in the form: when and by whom, how long an admin may still edit, the owner's delete. */}
          {entry && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Badge variant="success">{t('savedBadge')}</Badge>
              <TappableSurface
                href={savedEntryHref}
                fit
                chevron={false}
                className={cn('min-w-0 text-sm text-gray-600', savedEntryHref && '-mx-1.5 rounded-lg px-1.5 py-1 hover:bg-gray-50')}
              >
                <span className="inline-flex flex-wrap items-center gap-x-1">
                  <span>{t('createdLabel')} {formatDateTime(entry.created_at, locale)}</span>
                  {createdByName && <span>{t('byLabel')} {createdByName}</span>}
                  {savedEntryHref && <ChevronRight size={14} className="text-gray-400" aria-hidden="true" />}
                </span>
              </TappableSurface>
              {!isOwner && editable && deadline && (
                <Badge variant="success" icon={<Clock3 size={15} aria-hidden="true" />} className="max-w-full whitespace-normal">
                  {t('editUntil', { time: formatDateTime(deadline, locale) })}
                  <span className="ml-1 rounded-full bg-surface/70 px-2 py-0.5 tabular-nums">{formatRemaining(remainingMs)}</span>
                </Badge>
              )}
              {editable && isOwner && !dayClosed && !monthClosed && (
                <Button variant="dangerOutline" size="sm" disabled={saving} onClick={handleDelete} icon={<Trash2 size={15} aria-hidden="true" />}>
                  {tc('delete')}
                </Button>
              )}
            </div>
          )}
        </div>

        {dayClosed || monthClosed ? (
          <InlineAlert variant="danger" className="mt-4">{tc(monthClosed ? 'monthClosed' : 'dayClosed')}</InlineAlert>
        ) : locked && (
          <InlineAlert variant="warning" className="mt-4">{t('entryLocked')}</InlineAlert>
        )}

        {qr.status === 'uncounted' && !monthClosed && <QrUncountedAlert isCollected={dayClosed} isLocked={locked} saving={saving} />}

        {/* A closed month takes no late photo either (278). */}
        {terminal.status === 'missing' && !monthClosed && <TerminalMissingAlert date={form.date} isCollected={dayClosed} />}

        <div className={cn('mt-5 grid gap-4', PAYMENT_GRID[fields.length])}>
          {fields.map((card) => (card === 'qr_income' ? (
            <QrIncomeField
              key="qr_income"
              field={qr}
              value={form.qr_income}
              entry={entry}
              day={onlineDay.day}
              today={businessToday}
              disabled={disabled}
              retrying={onlineDay.refreshing}
              onChange={(value) => setField('qr_income', value)}
              onRetry={canSeeOnlinePayments ? () => void onlineDay.refresh() : undefined}
              onSelectDate={(next) => void selectDate(next)}
            />
          ) : card.key === 'terminal_income' && !terminalTyped ? (
            <TerminalReportField
              key={card.key}
              field={terminal}
              date={form.date}
              withoutQr={hasQrField}
              retrying={reportDay.refreshing}
              onRetry={() => void reportDay.refresh()}
            />
          ) : (
            <PaymentField
              key={card.key}
              id={`daily-cash-${card.key}`}
              label={card.label}
              value={form[card.key]}
              disabled={disabled}
              onChange={(value) => {
                if (card.key === 'terminal_income') onlinePayments.typed(parseAmount(value));
                setField(card.key, value);
              }}
              icon={card.icon}
              currency={tc('currency')}
            >
              {card.key === 'terminal_income' && hasQrField && <p className="mt-2 text-xs leading-5 text-gray-500">{t('qr.terminalWithout')}</p>}
              {card.key === 'terminal_income' && <OnlinePaymentsCount payments={onlinePayments} canCount={canCountPayments && !hasQrField} disabled={disabled} onSelectDate={(next) => void selectDate(next)} />}
            </PaymentField>
          )))}
        </div>

        <Field label={t('commentOptional')} htmlFor="daily-cash-comment" className="mt-5">
          <Textarea
            id="daily-cash-comment"
            rows={3}
            maxLength={300}
            showCount
            placeholder={t('commentPlaceholder')}
            value={form.comment}
            disabled={disabled}
            onChange={(event) => setField('comment', event.target.value)}
          />
        </Field>

        {shownError && <InlineAlert variant="danger" className="mt-4">{shownError}</InlineAlert>}

        <div className="mt-5 flex flex-col gap-4 border-t border-gray-200 pt-5 sm:flex-row sm:items-end sm:justify-between">
          {/* After a failed load the figures are unknown, not zero: the alert above is all that shows. */}
          {!loadFailed && (
            <div className="min-w-0" aria-live="polite">
              <p className="micro-label">{t('totalGameClubIncome')}</p>
              <p className="display-tight mt-1.5 break-words text-[length:var(--type-stat)] leading-tight tabular-nums text-gray-950">
                <Money amount={total} currencyClassName="text-sm font-medium text-gray-500" />
              </p>
              {isQrMissing(qr) && <p className="mt-1 text-xs text-warning-700">{t('qr.totalWithout')}</p>}
              {terminalAmount === null && <p className="mt-1 text-xs text-warning-700">{t('terminalReport.totalWithout')}</p>}
            </div>
          )}
          {/* Phones: Save first and full width; wider: Reset, then Save at the end. */}
          <div className="flex flex-col-reverse gap-3 sm:ml-auto sm:flex-row sm:items-center">
            <Button type="button" variant="ghost" disabled={saving || loadFailed || (!isDirty && !onlinePayments.current)} onClick={handleReset}>
              {t('reset')}
            </Button>
            <Button type="submit" size="lg" arrow className="w-full sm:w-auto" disabled={disabled || onlinePayments.counting} loading={saving} loadingLabel={tc('saving')}>
              {t('saveEntry')}
            </Button>
          </div>
        </div>
      </Card>

      {summaryFailed || loadFailed ? (
        !loadFailed && canSeeBarSales && (
          <LoadErrorAlert retrying={saving} onRetry={() => void refreshSummary(form.date)}>
            {t('summaryLoadError')}
          </LoadErrorAlert>
        )
      ) : canSeeBarSales && (
        <Card as="section">
          <SectionHeading size="sm" title={t('daySummary')} description={formatDateOnly(form.date, locale)} />
          <div className={cn('mt-4 grid gap-2', summaryGrid[summaryTileCount])}>
            <StatTile variant="soft" size="sm" href={linkIfAllowed(closingStockHref(form.date))} label={t('barSales')} value={formatCurrency(barSummary.sales)} unit={tc('currency')} />
            {/* Bar and game club profit need the expense and debt ledgers, read only for these members. */}
            {canSeeNetProfit && (
              <StatTile variant="soft" size="sm" href={linkIfAllowed(financialAnalysisHref(form.date.slice(0, 7)))} label={tb('profit')} value={formatCurrency(barSummary.profit)} unit={tc('currency')} tone={toneForAmount(barSummary.profit)} rows={barProfitRows} />
            )}
            {showGameClubProfit && (
              <StatTile variant="soft" size="sm" href={linkIfAllowed(financialAnalysisHref(form.date.slice(0, 7)))} label={t('gameClubProfit')} value={formatCurrency(gameClubProfit)} unit={tc('currency')} tone={toneForAmount(gameClubProfit)} rows={gameClubProfitRows} />
            )}
          </div>
        </Card>
      )}

      {/* The day's online payments, for checking Terminal or QR; a failed form load leaves both unknown. */}
      {showOnlinePayments && selectedClubId && (
        <OnlinePaymentsCard
          clubId={selectedClubId}
          date={form.date}
          today={businessToday}
          payments={onlineDay}
          terminal={entry && terminal.status !== 'missing' ? Number(entry.terminal_income ?? 0) : null}
          qr={hasQrField ? { saved: entry && qrIncomeOf(entry), isTyped: qr.status === 'typed' && (entry !== null || onlineDay.day?.qr?.kind !== 'auto') } : null}
          showPayments={isOwner}
          showMonth={canSeeMonth}
          onSelectDate={(next) => void selectDate(next)}
        />
      )}

      {/* The month around the selected day: totals, missing days and a calendar to jump with. */}
      {canSeeMonth && !loadFailed && (
        <DailyCashMonthGlance
          clubId={selectedClubId}
          date={form.date}
          today={businessToday}
          enabledPaymentMethods={enabledPaymentMethods}
          version={`${monthVersion}${terminalChange}`}
          onSelectDate={selectDate}
          // Month to date is the month's income entries, through today.
          monthIncomeHref={(range) => linkIfAllowed(reportsHref(rangeThrough(range, businessToday), { category: 'income' }))}
        />
      )}

      <ExpenseModal
        open={expenseDialogOpen}
        onClose={() => setExpenseDialogOpen(false)}
        onSaved={async () => {
          setExpenseDialogOpen(false);
          showToast(tr('expenseRegistered'));
          // A new expense changes the day's net profit tile.
          await refreshSummary(form.date);
        }}
      />

      {isOwner && selectedClubId ? (
        shortageDialog ? (
          <CashShortageModal
            clubId={selectedClubId}
            defaultMonth={form.date.slice(0, 7)}
            today={businessToday}
            enabledPaymentMethods={enabledPaymentMethods}
            employees={shortageDialog.employees}
            onCancel={() => setShortageDialog(null)}
            onSaved={async () => {
              setShortageDialog(null);
              showToast(tsh('savedToast'));
              // A shortage is an expense: the day's profit tiles change.
              await refreshSummary(form.date);
            }}
          />
        ) : null
      ) : null}

      {toastElement}
      <OnlinePaymentsQuestion payments={onlinePayments} terminal={values.terminalIncome} />
      {confirmDialog}
    </div>
  );
}
