'use client';

// Route: /debts

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { announceActivity } from '@/lib/activityNotices';
import { useClub } from '@/components/layout/DashboardShell';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  CurrencyInput,
  DatePicker,
  DetailHero,
  DetailList,
  type DetailListItem,
  EmptyState,
  Field,
  IconButton,
  InlineAlert,
  Input,
  LoadErrorAlert,
  MetricCard,
  Modal,
  Money,
  NoteField,
  PageHeader,
  SectionHeading,
  SegmentedControl,
  SkeletonStatus,
  TappableSurface,
  type SegmentedOption,
  Skeleton,
  PresenceItem,
  SearchInput,
  useEntryNoteGuard,
  useListPresence,
  useToast,
  MetricMoney,
  metricGridClassName,
  focusRingInsetClassName,
} from '@/components/PresentationFoundation';
import { DebtsSkeleton } from './DebtsSkeleton';
import { DebtsPeriodCard } from './DebtsPeriodCard';
import { DebtorSuggestions } from './DebtorSuggestions';
import { isNoteRequiredError } from '@/lib/entryNote';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { cn } from '@/lib/utils';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { isDayCollectedError } from '@/lib/supabase/dailyCashCollections';
import { debtPaymentIsRecorded } from '@/lib/supabase/debtPayments';
import { useBusinessRollover } from '@/lib/useBusinessPeriod';
import { useClubQuery } from '@/lib/useClubQuery';
import { usePageSearch, useQuickAction } from '@/lib/quickActions';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { formatCurrency, formatDate, formatDateTime, formatNumber, parseCurrencyInput } from '@/lib/formatters';
import { dayRange, reportsHref } from '@/lib/detailLinks';
import Link from 'next/link';
import {
  calculateRemainingDebt,
  canManageDebts,
  classifyDebtPaymentInsertError,
  debtAgeDays,
  debtPersonKey,
  getDebtStatus,
  isNewDebtor,
  latestPaymentDateByDebt,
  openDebtsByPerson,
  OVERDUE_DEBT_DAYS,
  isOverdueDebtAge,
  sortOpenDebts,
  suggestDebtors,
  summarizeDebts,
  type OpenDebtSort,
} from '@/lib/calculations/debt';
import { debtsAddedInRange, debtsOpenOn, debtsPeriodFilterFromParams } from '@/lib/calculations/debtPeriod';
import type { LaterDebtPaymentRow } from '@/lib/calculations/dashboardSnapshot';
import { getDebtDateIssue, validateDebtPayment } from '@/lib/validation';
import { ChevronRight, CircleCheck, HandCoins, Plus, Users, Wallet } from 'lucide-react';
import { ExportButton, type ExportFile } from '@/components/ExportButton';
import { sheetFileName } from '@/lib/sheetExport';
import { defaultPaymentMethod } from '@/lib/paymentMethods';
import { PAYMENT_METHOD_ICONS } from '@/components/paymentMethodIcons';
import type { NewDebt, DebtPayment, EntryPaymentMethod } from '@/types';
import { scrollBehavior } from '@/lib/scroll';

const DEBT_COLUMNS = 'id,club_id,person_name,date,amount,paid_amount,remaining_amount,category,comment,status,created_by,created_at,updated_at';
const DEBT_PAYMENT_COLUMNS = 'id,club_id,debt_id,date,amount,payment_method,comment,created_at';

type DebtStatusVariant = 'danger' | 'warning' | 'success';

function statusVariant(status: string): DebtStatusVariant {
  if (status === 'paid') return 'success';
  if (status === 'partial') return 'warning';
  return 'danger';
}

/** Single source for the outstanding amount shown in the list, the modal and validation. */
function remainingFor(debt: Pick<NewDebt, 'amount' | 'paid_amount'>): number {
  return calculateRemainingDebt(Number(debt.amount) || 0, Number(debt.paid_amount) || 0);
}

/** Payments dated after an "open on" day, with the debts they were read for. */
interface LaterPaymentsRead {
  key: string | null;
  rows: LaterDebtPaymentRow[];
}
const EMPTY_LATER_PAYMENTS: LaterPaymentsRead = { key: null, rows: [] };

/** A short list needs no search box. */
const SEARCH_MIN_DEBTS = 6;
const debtKey = (debt: { id: string }) => debt.id;

export default function DebtsPage() {
  const t = useTranslations('debts');
  const tc = useTranslations('common');
  const addNote = useEntryNoteGuard();
  const payNote = useEntryNoteGuard();
  const { selectedClubId, businessDayStartHour, enabledPaymentMethods, role } = useClub();
  const { locale } = useAppLocale();
  const { showToast, toastElement } = useToast();
  const businessToday = useBusinessToday(businessDayStartHour);

  const [addOpen, setAddOpen] = useState(false);
  const [payDebtId, setPayDebtId] = useState<string | null>(null);
  const [payments, setPayments] = useState<DebtPayment[]>([]);
  /** The debt whose details sheet is open (read-only, with its payments). */
  const [detailDebtId, setDetailDebtId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showPaid, setShowPaid] = useState(false);
  // `?search=<name>` (from the dashboard's debtors list) opens the page filtered to that person.
  const searchParams = useSearchParams();
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  // A person picked in the command palette opens the list narrowed to them.
  usePageSearch('debts', setSearch);
  // A dated figure opens the debts behind it: added in a period (`?from&to`) or open on a day (`?asOf`).
  const periodFrom = searchParams.get('from');
  const periodTo = searchParams.get('to');
  const periodAsOf = searchParams.get('asOf');
  const periodFilter = useMemo(
    () => debtsPeriodFilterFromParams({ from: periodFrom, to: periodTo, asOf: periodAsOf }),
    [periodFrom, periodTo, periodAsOf],
  );
  const openOnDate = periodFilter?.kind === 'openOn' ? periodFilter.asOf : null;
  const [sort, setSort] = useState<OpenDebtSort>('newest');
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentsError, setPaymentsError] = useState('');
  // Club the open modal belongs to; a submit is refused if the selected club changed meanwhile.
  const [formClubId, setFormClubId] = useState<string | null>(null);
  const paymentsRequestSequence = useRef(0);
  // Client ids reused across retries of one submit, so a save whose response was
  // lost is recorded once (as /api/expenses does). Cleared on open, edit and success.
  const addRequestId = useRef<string | null>(null);
  const payRequestId = useRef<string | null>(null);
  const canManage = canManageDebts(role);

  const [addForm, setAddForm] = useState({
    person_name: '',
    amount: '',
    date: businessToday,
    category: 'other',
    comment: '',
  });

  const [payForm, setPayForm] = useState({
    amount: '',
    payment_method: defaultPaymentMethod(enabledPaymentMethods),
    date: businessToday,
    comment: '',
  });

  // A new business day moves untouched form dates forward; a date the user picked is kept.
  useBusinessRollover(businessToday, (previousToday, nextToday) => {
    setAddForm((prev) => (prev.date === previousToday ? { ...prev, date: nextToday } : prev));
    setPayForm((prev) => (prev.date === previousToday ? { ...prev, date: nextToday } : prev));
  });

  // Edited values are a different record, not a retry of the last attempt.
  useEffect(() => { addRequestId.current = null; }, [addForm]);
  useEffect(() => { payRequestId.current = null; }, [payForm, payDebtId]);

  // A payment method the club no longer accepts falls back to its default.
  useEffect(() => {
    setPayForm((prev) => (enabledPaymentMethods.some((method) => method === prev.payment_method)
      ? prev
      : { ...prev, payment_method: defaultPaymentMethod(enabledPaymentMethods) }));
  }, [enabledPaymentMethods]);

  // Switching clubs closes any open form and drops cached payment history of the previous club.
  useEffect(() => {
    paymentsRequestSequence.current += 1;
    setAddOpen(false);
    setPayDebtId(null);
    setPayments([]);
    setPaymentsLoading(false);
    setPaymentsError('');
    setFormClubId(null);
    setError('');
  }, [selectedClubId]);

  const loadDebts = useCallback(async (isCurrent: () => boolean) => {
    if (!selectedClubId) return [];
    try {
      const supabase = createClient();
      // Every debt counts toward the totals, so read past the 1,000-row response cap.
      const { data, error: fetchError } = await fetchAllRows<NewDebt>(() => supabase
        .from('new_debts')
        .select(DEBT_COLUMNS)
        .eq('club_id', selectedClubId)
        .order('date', { ascending: false })
        .order('id'));
      if (fetchError) throw fetchError;
      return data ?? [];
    } catch (fetchError) {
      if (isCurrent()) console.error('Failed to load debts', fetchError);
      throw fetchError;
    }
  }, [selectedClubId]);
  const { data: debts, loading, error: loadError, reload: reloadDebts } = useClubQuery<NewDebt[]>(loadDebts, []);

  const paidAmountsKey = useMemo(() => `${debts.length}:${debts.reduce((sum, debt) => sum + (Number(debt.paid_amount) || 0), 0)}`, [debts]);
  // The debts the later payments must be read for: a payment recorded here changes the paid
  // amounts, and so the rebuilt balances. Rows read for any other key are not this view's.
  const laterPaymentsKey = openOnDate && !loading ? `${selectedClubId}|${openOnDate}|${paidAmountsKey}` : null;
  // Open on a past day: today's balances plus the payments dated after it rebuild that day's (append-only ledger).
  const loadLaterPayments = useCallback(async (): Promise<LaterPaymentsRead> => {
    if (!selectedClubId || !openOnDate || !laterPaymentsKey) return EMPTY_LATER_PAYMENTS;
    const supabase = createClient();
    const { data, error: fetchError } = await fetchAllRows<LaterDebtPaymentRow>(() => supabase
      .from('debt_payments')
      .select('debt_id,date,amount')
      .eq('club_id', selectedClubId)
      .gt('date', openOnDate)
      .order('date', { ascending: true })
      .order('id'));
    if (fetchError) {
      console.error('Failed to load later debt payments', fetchError);
      throw fetchError;
    }
    return { key: laterPaymentsKey, rows: data ?? [] };
  }, [selectedClubId, openOnDate, laterPaymentsKey]);
  // Read once the debts are in, so the first load is not followed by a second one.
  const laterPayments = useClubQuery<LaterPaymentsRead>(laterPaymentsKey ? loadLaterPayments : null, EMPTY_LATER_PAYMENTS);
  // Until a read for the current debts has landed, that day's balances are unknown, not "nothing paid later".
  const laterPaymentsKnown = laterPaymentsKey !== null && laterPayments.data.key === laterPaymentsKey;

  // Paid dates are read only once the paid list is open, and again whenever a debt becomes paid.
  const paidDebtsKey = debts.filter((d) => d.status === 'paid').map((d) => d.id).join(',');
  const loadPaidDates = useCallback(async () => {
    if (!selectedClubId) return {};
    const supabase = createClient();
    const { data, error: fetchError } = await fetchAllRows<Pick<DebtPayment, 'debt_id' | 'date'>>(() => supabase
      .from('debt_payments')
      .select('debt_id,date')
      .eq('club_id', selectedClubId)
      .order('date', { ascending: false })
      .order('id'));
    if (fetchError) {
      console.error('Failed to load debt paid dates', fetchError);
      throw fetchError;
    }
    return latestPaymentDateByDebt(data ?? []);
    // paidDebtsKey is a dependency so a newly paid debt gets its date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedClubId, paidDebtsKey]);
  const { data: paidDates } = useClubQuery<Record<string, string>>(
    showPaid && paidDebtsKey ? loadPaidDates : null,
    {},
  );

  async function loadPayments(debtId: string, clubId: string) {
    const requestId = ++paymentsRequestSequence.current;
    setPaymentsLoading(true);
    setPaymentsError('');

    try {
      const supabase = createClient();
      const { data, error: fetchError } = await fetchAllRows<DebtPayment>(() => supabase
        .from('debt_payments')
        .select(DEBT_PAYMENT_COLUMNS)
        .eq('club_id', clubId)
        .eq('debt_id', debtId)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id'));
      if (requestId !== paymentsRequestSequence.current) return;
      if (fetchError) {
        console.error('Failed to load debt payments', fetchError);
        setPaymentsError(t('paymentsLoadError'));
        return;
      }
      setPayments(data ?? []);
    } catch (fetchError) {
      if (requestId !== paymentsRequestSequence.current) return;
      console.error('Failed to load debt payments', fetchError);
      setPaymentsError(t('paymentsLoadError'));
    } finally {
      if (requestId === paymentsRequestSequence.current) setPaymentsLoading(false);
    }
  }

  function openPayModal(debtId: string) {
    if (!selectedClubId) return;
    setPayDebtId(debtId);
    setFormClubId(selectedClubId);
    setPayForm({ amount: '', payment_method: defaultPaymentMethod(enabledPaymentMethods), date: businessToday, comment: '' });
    payNote.reset();
    setError('');
    // Never show the previously opened debt's history while this one loads.
    setPayments([]);
    void loadPayments(debtId, selectedClubId);
  }

  function closePayModal() {
    paymentsRequestSequence.current += 1;
    setPaymentsLoading(false);
    setPayDebtId(null);
  }

  function openDetail(debtId: string) {
    if (!selectedClubId) return;
    setDetailDebtId(debtId);
    setPayments([]);
    void loadPayments(debtId, selectedClubId);
  }

  function retryDetailPayments() {
    if (detailDebtId && selectedClubId) void loadPayments(detailDebtId, selectedClubId);
  }

  function closeDetail() {
    paymentsRequestSequence.current += 1;
    setPaymentsLoading(false);
    setDetailDebtId(null);
  }

  function openAddDebtModal(personName = '') {
    setAddForm({
      person_name: personName,
      amount: '',
      date: businessToday,
      category: 'other',
      comment: '',
    });
    addNote.reset();
    setError('');
    setFormClubId(selectedClubId || null);
    setAddOpen(true);
  }

  // Reached through "Add a debt" in the quick-add sheet or the command palette.
  useQuickAction('debt', () => openAddDebtModal(), canManage && Boolean(selectedClubId));

  async function handleAddDebt(e: React.FormEvent) {
    e.preventDefault();
    const amount = parseCurrencyInput(addForm.amount);
    if (!selectedClubId) { setError(tc('error')); return; }
    if (formClubId !== selectedClubId) { setError(t('clubChanged')); return; }
    if (!amount || amount <= 0) { setError(tc('invalidAmount')); return; }
    if (!addForm.person_name.trim()) { setError(tc('required')); return; }
    const dateIssue = getDebtDateIssue({ date: addForm.date, businessDate: businessToday });
    if (dateIssue) { setError(dateIssue === 'future' ? t('futureDateError') : tc('error')); return; }
    if (!addNote.check(addForm.comment)) { setError(''); return; }
    setSaving(true);
    setError('');

    try {
      const supabase = createClient();
      // Verified with the auth server; migration 075 also defaults and checks this column.
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user) {
        console.error('Failed to verify the signed-in user', userError);
        setError(t('saveError'));
        return;
      }

      const { error: err } = await supabase.from('new_debts').insert({
        id: (addRequestId.current ??= crypto.randomUUID()),
        club_id: selectedClubId,
        person_name: addForm.person_name.trim(),
        amount,
        remaining_amount: amount,
        date: addForm.date,
        category: addForm.category,
        comment: addForm.comment.trim() || null,
        status: 'unpaid',
        created_by: user.id,
      });

      // 23505 on our own id: an earlier attempt of this submit was already saved.
      if (err && err.code !== '23505') {
        console.error('Failed to save debt', err);
        if (isNoteRequiredError(err)) { addNote.reject(addForm.comment); return; }
        setError(isDayCollectedError(err) ? tc('dayClosed') : t('saveError'));
        return;
      }

      announceActivity(selectedClubId);
      addRequestId.current = null;
      setAddOpen(false);
      showToast(t('debtSaved'));
      await reloadDebts({ silent: true });
    } catch (saveError) {
      console.error('Failed to save debt', saveError);
      setError(t('saveError'));
    } finally {
      setSaving(false);
    }
  }

  async function handleAddPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payDebtId) return;
    const amount = parseCurrencyInput(payForm.amount);
    if (!selectedClubId) { setError(tc('error')); return; }
    if (formClubId !== selectedClubId) { setError(t('clubChanged')); return; }
    if (!amount || amount <= 0) { setError(tc('invalidAmount')); return; }
    const debt = debts.find((row) => row.id === payDebtId);
    if (!debt) { setError(tc('error')); return; }
    const dateIssue = getDebtDateIssue({
      date: payForm.date,
      businessDate: businessToday,
      debtDate: debt.date,
    });
    if (dateIssue) {
      setError(
        dateIssue === 'future'
          ? t('futureDateError')
          : dateIssue === 'before_debt'
            ? t('paymentBeforeDebtDate')
            : tc('error'),
      );
      return;
    }
    const paymentValidation = validateDebtPayment({
      paymentAmount: amount,
      remainingDebt: remainingFor(debt),
    });
    if (!paymentValidation.valid) { setError(t('paymentExceedsRemaining')); return; }
    if (!payNote.check(payForm.comment)) { setError(''); return; }
    setSaving(true);
    setError('');

    try {
      const supabase = createClient();
      const paymentId = (payRequestId.current ??= crypto.randomUUID());
      const { error: err } = await supabase.from('debt_payments').insert({
        id: paymentId,
        club_id: selectedClubId,
        debt_id: payDebtId,
        amount,
        payment_method: payForm.payment_method,
        date: payForm.date,
        comment: payForm.comment.trim() || null,
      });

      // 23505 on our own id: an earlier attempt of this submit was already saved.
      // The overpayment trigger runs first, so a saved retry can also arrive as
      // "exceeds remaining"; only then does the row itself settle it.
      const issue = err ? classifyDebtPaymentInsertError(err) : null;
      const alreadySaved = !err || err.code === '23505'
        || (issue === 'exceeds_remaining' && await debtPaymentIsRecorded(supabase, selectedClubId, paymentId));
      if (err && !alreadySaved) {
        console.error('Failed to save debt payment', err);
        if (isNoteRequiredError(err)) { payNote.reject(payForm.comment); return; }
        setError(
          isDayCollectedError(err)
            ? tc('dayClosed')
            : issue === 'exceeds_remaining'
              ? t('paymentExceedsRemaining')
              : issue === 'before_debt_date'
                ? t('paymentBeforeDebtDate')
                : issue === 'future_date'
                  ? t('futureDateError')
                  : t('saveError'),
        );
        // Another payment may have landed first: show the current balance and history.
        if (issue === 'exceeds_remaining') {
          void loadPayments(payDebtId, selectedClubId);
          await reloadDebts({ silent: true });
        }
        return;
      }

      announceActivity(selectedClubId);
      payRequestId.current = null;
      closePayModal();
      showToast(t('paymentSaved'));
      await reloadDebts({ silent: true });
    } catch (saveError) {
      console.error('Failed to save debt payment', saveError);
      setError(t('saveError'));
    } finally {
      setSaving(false);
    }
  }

  const activeDebt = payDebtId ? debts.find((d) => d.id === payDebtId) : null;
  const unpaid = useMemo(() => debts.filter((d) => d.status !== 'paid'), [debts]);
  const paid = useMemo(() => debts.filter((d) => d.status === 'paid'), [debts]);
  // A debt paid off folds out of Outstanding and grows into Paid.
  // The search narrows both lists; the totals above always describe every debt.
  const searchQuery = search.trim().toLocaleLowerCase();
  const unpaidMatching = useMemo(
    () => (searchQuery ? unpaid.filter((debt) => debt.person_name.toLocaleLowerCase().includes(searchQuery)) : unpaid),
    [unpaid, searchQuery],
  );
  const paidMatching = useMemo(
    () => (searchQuery ? paid.filter((debt) => debt.person_name.toLocaleLowerCase().includes(searchQuery)) : paid),
    [paid, searchQuery],
  );
  const matchingRemaining = unpaidMatching.reduce((sum, debt) => sum + remainingFor(debt), 0);
  const unpaidSorted = useMemo(() => sortOpenDebts(unpaidMatching, sort), [unpaidMatching, sort]);
  const unpaidShown = useListPresence(unpaidSorted, debtKey);
  // A person with several open debts sees their whole balance on each of them.
  const personTotals = useMemo(() => openDebtsByPerson(unpaid), [unpaid]);
  // People already in the ledger whose name matches what is typed in the add-debt form.
  const debtorSuggestions = useMemo(
    () => (addOpen ? suggestDebtors(debts, addForm.person_name) : []),
    [addOpen, debts, addForm.person_name],
  );
  const addingNewDebtor = useMemo(
    () => addOpen && isNewDebtor(debts, addForm.person_name),
    [addOpen, debts, addForm.person_name],
  );
  const oldestUnpaid = unpaid.reduce<NewDebt | null>((oldest, debt) => (!oldest || debt.date < oldest.date ? debt : oldest), null);
  const overdueCount = unpaid.filter((debt) => isOverdueDebtAge(debtAgeDays(debt.date, businessToday))).length;
  const sortOptions: SegmentedOption<OpenDebtSort>[] = [
    { value: 'newest', label: t('sortNewest') },
    { value: 'largest', label: t('sortLargest') },
    { value: 'oldest', label: t('sortOldest') },
  ];
  const paidShown = useListPresence(paidMatching, debtKey);
  const scrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  };
  /** A summary card orders the outstanding list by what its figure is about (largest, or oldest and overdue first); a second tap restores the default order. */
  const showOutstanding = (order: OpenDebtSort) => {
    if (sort === order) {
      setSort('newest');
      return;
    }
    setSort(order);
    scrollToSection('debts-outstanding');
  };
  /** The paid total opens the paid list; a second tap folds it away. */
  const togglePaidList = () => {
    if (!showPaid) scrollToSection('debts-paid');
    setShowPaid((value) => !value);
  };
  const { outstandingTotal, debtorCount, paidTotal } = useMemo(() => summarizeDebts(debts), [debts]);
  const periodView = useMemo(() => {
    if (!periodFilter) return null;
    return periodFilter.kind === 'added'
      ? debtsAddedInRange(debts, periodFilter)
      : debtsOpenOn(debts, laterPayments.data.rows, periodFilter.asOf);
  }, [debts, laterPayments.data, periodFilter]);
  /** Every debt, open ones first as on the page, with what is still owed. */
  function exportDebts(): ExportFile {
    const statusTone = { unpaid: 'danger', partial: 'warning', paid: 'success' } as const;
    const rows = [...unpaid, ...paid].map((debt) => {
      const status = getDebtStatus(debt.amount, debt.paid_amount);
      return [
        debt.person_name,
        debt.date,
        Number(debt.amount) || 0,
        Number(debt.paid_amount) || 0,
        remainingFor(debt),
        { value: t(status), tone: statusTone[status] },
        debt.comment ?? '',
      ];
    });
    return {
      fileName: sheetFileName('debts', businessToday),
      sheets: [{
        name: t('title'),
        period: formatDate(businessToday, locale),
        columns: [
          { header: t('personName') },
          { header: t('date'), type: 'date' },
          { header: `${t('amount')} (${tc('currency')})`, type: 'money', total: true },
          { header: `${t('paidAmount')} (${tc('currency')})`, type: 'money', total: true },
          { header: `${t('remaining')} (${tc('currency')})`, type: 'money', total: true },
          { header: t('status') },
          { header: t('comment'), type: 'longText' },
        ],
        rows,
      }],
    };
  }

  const activePayments = payDebtId ? payments : [];
  const detailDebt = detailDebtId ? debts.find((d) => d.id === detailDebtId) ?? null : null;
  const paymentMethodOptions = enabledPaymentMethods.map((method) => {
    const Icon = PAYMENT_METHOD_ICONS[method];
    return { value: method, label: tc(`paymentMethods.${method}`), icon: <Icon size={18} aria-hidden="true" /> };
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('title')}
        action={(
          <>
            {debts.length > 0 && (
              <ExportButton build={exportDebts} />
            )}
            {canManage && (
              <Button onClick={() => openAddDebtModal()} icon={<Plus size={16} aria-hidden="true" />}>
                {t('addDebt')}
              </Button>
            )}
          </>
        )}
      />

      {loading ? (
        <SkeletonStatus><DebtsSkeleton period={periodFilter !== null} /></SkeletonStatus>
      ) : loadError ? (
        <LoadErrorAlert retrying={loading} onRetry={() => void reloadDebts()}>
          {t('loadError')}
        </LoadErrorAlert>
      ) : debts.length === 0 && !periodFilter ? (
        <Card>
          <EmptyState
            icon={Users}
            title={tc('noData')}
            action={canManage ? (
              <Button onClick={() => openAddDebtModal()} icon={<Plus size={16} aria-hidden="true" />}>{t('addDebt')}</Button>
            ) : undefined}
          />
        </Card>
      ) : (
        <>
          {periodFilter && periodView && (
            <DebtsPeriodCard
              filter={periodFilter}
              view={periodView}
              loading={periodFilter.kind === 'openOn' && !laterPayments.error && (laterPayments.loading || !laterPaymentsKnown)}
              error={periodFilter.kind === 'openOn' && Boolean(laterPayments.error)}
              onRetry={() => void laterPayments.reload()}
              onOpen={openDetail}
              locale={locale}
            />
          )}

          <section className={cn(metricGridClassName, 'sm:grid-cols-3')}>
            <MetricCard
              label={t('outstandingTotal')}
              value={<MetricMoney amount={outstandingTotal} />}
              tone={outstandingTotal > 0 ? 'danger' : 'default'}
              icon={HandCoins}
              onClick={unpaid.length > 0 ? () => showOutstanding('largest') : undefined}
              selected={unpaid.length > 0 && sort === 'largest'}
            />
            <MetricCard
              label={t('debtorsCount')}
              value={formatNumber(debtorCount)}
              icon={Users}
              onClick={unpaid.length > 0 ? () => showOutstanding('oldest') : undefined}
              selected={unpaid.length > 0 && sort === 'oldest'}
              helper={oldestUnpaid ? (
                <>
                  {t('oldestDebt', { count: debtAgeDays(oldestUnpaid.date, businessToday) })}
                  {overdueCount > 0 && ` · ${t('overdueCount', { count: overdueCount, days: OVERDUE_DEBT_DAYS })}`}
                </>
              ) : undefined}
            />
            <MetricCard
              label={t('paidTotal')}
              value={<MetricMoney amount={paidTotal} />}
              icon={CircleCheck}
              onClick={paid.length > 0 ? togglePaidList : undefined}
              selected={paid.length > 0 && showPaid}
            />
          </section>

          {/* Also while a search is set, so it can always be seen and cleared. */}
          {(debts.length > SEARCH_MIN_DEBTS || search !== '') && (
            <SearchInput
              className="sm:max-w-sm"
              value={search}
              onChange={setSearch}
              placeholder={t('search')}
            />
          )}

          {unpaid.length > 0 && (
            <Card as="section" padding="none" id="debts-outstanding" className="scroll-mt-20 overflow-hidden">
              <CardHeader>
                <SectionHeading
                  size="sm"
                  title={t('outstanding')}
                  badge={<Badge variant="neutral" size="sm">{searchQuery ? `${unpaidMatching.length} / ${unpaid.length}` : unpaid.length}</Badge>}
                  description={searchQuery && unpaidMatching.length > 0 ? (
                    <span role="status">{t('searchRemaining')}: <Money amount={matchingRemaining} className="font-semibold text-gray-900" /></span>
                  ) : undefined}
                />
              </CardHeader>
              {unpaidMatching.length > 2 && (
                <div className="border-b border-gray-100 px-4 py-2.5 sm:px-5">
                  <SegmentedControl variant="chips" label={t('sortLabel')} options={sortOptions} value={sort} onChange={setSort} />
                </div>
              )}
              {searchQuery && unpaidMatching.length === 0 && (
                <div role="status"><EmptyState compact title={t('searchNoMatches')} /></div>
              )}
              <ul className="divide-y divide-gray-100">
                {unpaidShown.map(({ key, item: debt, presence }) => {
                  const remaining = remainingFor(debt);
                  const status = getDebtStatus(debt.amount, debt.paid_amount);
                  const age = debtAgeDays(debt.date, businessToday);
                  const person = personTotals.get(debtPersonKey(debt.person_name));
                  return (
                    <PresenceItem key={key} presence={presence} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
                      <TappableSurface chevron={false} onClick={() => openDetail(debt.id)} className="min-w-0 flex-1 rounded-lg">
                        <span className="flex items-center gap-3">
                        <Avatar name={debt.person_name} tint />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="break-words font-semibold text-gray-900">{debt.person_name}</p>
                            <Badge variant={statusVariant(status)} size="sm">{t(status)}</Badge>
                            {isOverdueDebtAge(age) && <Badge variant="danger" size="sm">{t('ageDays', { count: age })}</Badge>}
                          </div>
                          <p className="mt-0.5 truncate text-xs text-gray-500" title={debt.comment ?? undefined}>
                            {formatDate(debt.date, locale)}
                            {age > 0 && !isOverdueDebtAge(age) ? ` · ${t('ageDays', { count: age })}` : ''}
                            {debt.comment ? ` · ${debt.comment}` : ''}
                          </p>
                          {person && person.count > 1 && (
                            <p className="mt-0.5 text-xs text-gray-500">
                              {t('personTotal', { count: person.count })}: <Money amount={person.remaining} className="font-semibold text-gray-700" />
                            </p>
                          )}
                        </div>
                        <ChevronRight size={15} aria-hidden="true" className="shrink-0 text-gray-300 group-hover:text-gray-500" />
                      </span>
                      </TappableSurface>
                      <div className="flex items-center justify-between gap-3 sm:justify-end">
                        <div className="text-right">
                          <p className={cn('font-semibold tabular-nums', remaining > 0 ? 'text-danger-600' : 'text-gray-900')}>
                            <Money amount={remaining} />
                          </p>
                          {debt.paid_amount > 0 && (
                            <p className="mt-0.5 whitespace-nowrap text-xs text-gray-500" title={t('paidAmount')}>
                              <span className="max-sm:sr-only">{t('paidAmount')}: </span>{formatCurrency(debt.paid_amount)} / {formatCurrency(debt.amount)}
                            </p>
                          )}
                        </div>
                        {canManage && (
                          <div className="flex shrink-0 items-center gap-1">
                            <Button size="sm" onClick={() => openPayModal(debt.id)} icon={<Wallet size={14} aria-hidden="true" />}>
                              {t('acceptPayment')}
                            </Button>
                            <IconButton
                              variant="ghost"
                              size="sm"
                              label={`${t('addDebt')} · ${debt.person_name}`}
                              icon={<Plus size={16} aria-hidden="true" />}
                              onClick={() => openAddDebtModal(debt.person_name)}
                            />
                          </div>
                        )}
                      </div>
                    </PresenceItem>
                  );
                })}
              </ul>
            </Card>
          )}

          {paid.length > 0 && (
            <Card as="section" padding="none" id="debts-paid" className="scroll-mt-20 overflow-hidden">
              <CardHeader>
                <SectionHeading
                  size="sm"
                  title={t('paid')}
                  badge={<Badge variant="neutral" size="sm">{searchQuery ? `${paidMatching.length} / ${paid.length}` : paid.length}</Badge>}
                  action={(
                    <Button variant="ghost" size="sm" aria-expanded={showPaid} onClick={() => setShowPaid((value) => !value)}>
                      {showPaid ? t('hidePaid') : t('showPaid')}
                    </Button>
                  )}
                />
              </CardHeader>
              {showPaid && (
                <ul className="divide-y divide-gray-100">
                  {paidShown.map(({ key, item: debt, presence }) => (
                    <PresenceItem key={key} presence={presence} className="px-4 py-3 sm:px-5">
                      {/* The section is titled "Paid", so the row needs no badge: the name keeps the width on phones. */}
                      <TappableSurface chevron={false} onClick={() => openDetail(debt.id)} className="rounded-lg">
                        <span className="flex items-center gap-3">
                        <Avatar name={debt.person_name} size="sm" tint />
                        <span className="flex min-w-0 flex-1 flex-col gap-x-3 gap-y-0.5 sm:flex-row sm:items-center sm:justify-between">
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-gray-700">{debt.person_name}</span>
                            <span className="block text-xs text-gray-500">
                              {t('writtenOn', { date: formatDate(debt.date, locale) })}
                              {paidDates[debt.id] ? ` · ${t('paidOn', { date: formatDate(paidDates[debt.id], locale) })}` : ''}
                            </span>
                          </span>
                          <span className="shrink-0 font-semibold tabular-nums text-gray-500"><Money amount={debt.amount} /></span>
                        </span>
                        <ChevronRight size={15} aria-hidden="true" className="shrink-0 text-gray-300 group-hover:text-gray-500" />
                      </span>
                      </TappableSurface>
                    </PresenceItem>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </>
      )}

      <Modal
        open={Boolean(detailDebt)}
        onClose={closeDetail}
        title={detailDebt?.person_name ?? ''}
        footer={detailDebt ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              {canManage && remainingFor(detailDebt) > 0 && (
                <Button
                  icon={<Wallet size={14} aria-hidden="true" />}
                  onClick={() => {
                    const id = detailDebt.id;
                    closeDetail();
                    openPayModal(id);
                  }}
                >
                  {t('acceptPayment')}
                </Button>
              )}
              {canManage && (
                <Button
                  variant="outline"
                  icon={<Plus size={14} aria-hidden="true" />}
                  onClick={() => {
                    const name = detailDebt.person_name;
                    closeDetail();
                    openAddDebtModal(name);
                  }}
                >
                  {t('addDebt')}
                </Button>
              )}
            </div>
            <Button variant="secondary" onClick={closeDetail}>{tc('close')}</Button>
          </div>
        ) : undefined}
      >
        {detailDebt && (() => {
          const status = getDebtStatus(detailDebt.amount, detailDebt.paid_amount);
          const person = personTotals.get(debtPersonKey(detailDebt.person_name));
          const facts: DetailListItem[] = [
            { label: t('date'), value: formatDate(detailDebt.date, locale) },
            { label: t('amount'), value: <Money amount={detailDebt.amount} /> },
            { label: t('paidAmount'), value: <Money amount={detailDebt.paid_amount} /> },
            { label: t('detailsAge'), value: t('ageDays', { count: debtAgeDays(detailDebt.date, businessToday) }) },
            ...(person && person.count > 1 ? [{ label: t('personTotal', { count: person.count }), value: <Money amount={person.remaining} /> }] : []),
            { label: t('detailsRecordedAt'), value: formatDateTime(detailDebt.created_at, locale) },
            ...(detailDebt.comment ? [{ label: t('comment'), value: detailDebt.comment }] : []),
          ];
          return (
            <div className="space-y-5">
              <DetailHero
                badge={<Badge variant={statusVariant(status)} size="sm">{t(status)}</Badge>}
                title={t('remaining')}
                amount={<Money amount={remainingFor(detailDebt)} currencyClassName="text-sm font-medium text-gray-500" />}
                tone={remainingFor(detailDebt) > 0 ? 'danger' : 'neutral'}
              />
              <DetailList items={facts} />
              <div>
                <p className="mb-2 text-xs font-semibold text-gray-500">{t('debtPayments')}</p>
                {paymentsLoading ? (
                  <div role="status" aria-label={t('paymentsLoading')} className="space-y-2">
                    <Skeleton className="h-9 w-full rounded-lg bg-gray-100" />
                  </div>
                ) : paymentsError ? (
                  <LoadErrorAlert retrying={paymentsLoading} onRetry={retryDetailPayments}>
                    {paymentsError}
                  </LoadErrorAlert>
                ) : payments.length === 0 ? (
                  <EmptyState compact bordered title={t('detailsNoPayments')} />
                ) : (
                  <ul className="divide-y divide-gray-100 rounded-lg border border-gray-100">
                    {payments.map((p) => (
                      <li key={p.id}>
                        <Link
                          href={reportsHref(dayRange(p.date), { category: 'debt_payment' })}
                          className={cn('tappable group flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm text-gray-600 hover:bg-gray-50', focusRingInsetClassName)}
                        >
                          <span className="min-w-0">
                            {formatDate(p.date, locale)} · {tc.has(`paymentMethods.${p.payment_method}`) ? tc(`paymentMethods.${p.payment_method as EntryPaymentMethod}`) : p.payment_method}
                            {p.comment ? <span className="block break-words text-xs text-gray-500">{p.comment}</span> : null}
                          </span>
                          <span className="flex shrink-0 items-center gap-1 font-medium text-success-600">
                            +<Money amount={p.amount} />
                            <ChevronRight size={14} aria-hidden="true" className="text-gray-300" />
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          );
        })()}
      </Modal>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={t('addDebt')}
        locked={saving}
        footer={(
          <>
            <Button variant="secondary" onClick={() => setAddOpen(false)} disabled={saving}>{tc('cancel')}</Button>
            <Button type="submit" form="add-debt-form" loading={saving} loadingLabel={tc('saving')}>{tc('save')}</Button>
          </>
        )}
      >
        <form id="add-debt-form" onSubmit={handleAddDebt} className="space-y-4">
          <Field label={t('personName')} htmlFor="debt-person" required>
            <Input
              id="debt-person"
              type="text"
              maxLength={120}
              value={addForm.person_name}
              onChange={(e) => setAddForm((p) => ({ ...p, person_name: e.target.value }))}
              autoComplete="off"
              aria-describedby={debtorSuggestions.length > 0 || addingNewDebtor ? 'debt-person-suggestions' : undefined}
              required
            />
            <DebtorSuggestions
              id="debt-person-suggestions"
              suggestions={debtorSuggestions}
              newPerson={addingNewDebtor}
              onPick={(name) => setAddForm((p) => ({ ...p, person_name: name }))}
            />
          </Field>
          <Field label={t('amount')} htmlFor="debt-amount" required>
            <CurrencyInput
              id="debt-amount"
              value={addForm.amount}
              onValueChange={(value) => setAddForm((p) => ({ ...p, amount: value }))}
              trailingAddon={tc('currency')}
              required
            />
          </Field>
          <Field label={t('date')}>
            <DatePicker
              ariaLabel={t('date')}
              value={addForm.date}
              onChange={(value) => setAddForm((previous) => ({ ...previous, date: value }))}
              max={businessToday}
            />
          </Field>
          <NoteField
            guard={addNote}
            id="debt-comment"
            label={t('comment')}
            maxLength={250}
            placeholder={t('commentPlaceholder')}
            value={addForm.comment}
            onChange={(value) => setAddForm((p) => ({ ...p, comment: value }))}
          />
          {error && <InlineAlert variant="danger">{error}</InlineAlert>}
          {addNote.dialog}
        </form>
      </Modal>

      <Modal
        open={Boolean(payDebtId && activeDebt)}
        onClose={closePayModal}
        title={t('partialPayment')}
        locked={saving}
        footer={(
          <>
            <Button variant="secondary" onClick={closePayModal} disabled={saving}>{tc('cancel')}</Button>
            <Button type="submit" form="add-payment-form" loading={saving} loadingLabel={tc('saving')}>{tc('save')}</Button>
          </>
        )}
      >
        {activeDebt && payDebtId && (
          <form id="add-payment-form" onSubmit={handleAddPayment} className="space-y-4">
            <Card tone="muted" padding="sm">
              <p className="font-semibold text-gray-800">{activeDebt.person_name}</p>
              <p className="text-sm text-gray-500">
                {t('remaining')}: <Money amount={remainingFor(activeDebt)} className="font-semibold text-gray-900" />
              </p>
            </Card>

            {paymentsLoading ? (
              <div role="status" aria-label={t('paymentsLoading')} className="space-y-2">
                <Skeleton className="h-3 w-32 bg-gray-100" />
                <Skeleton className="h-9 w-full rounded-lg bg-gray-100" />
              </div>
            ) : paymentsError ? (
              <LoadErrorAlert
                retrying={paymentsLoading}
                onRetry={() => {
                  if (formClubId) void loadPayments(payDebtId, formClubId);
                }}
              >
                {paymentsError}
              </LoadErrorAlert>
            ) : activePayments.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold text-gray-500">{t('debtPayments')}</p>
                <ul className="divide-y divide-gray-100 rounded-lg border border-gray-100">
                  {activePayments.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm text-gray-600">
                      <span>{formatDate(p.date, locale)} · {tc.has(`paymentMethods.${p.payment_method}`) ? tc(`paymentMethods.${p.payment_method as EntryPaymentMethod}`) : p.payment_method}</span>
                      <span className="font-medium text-success-600">+<Money amount={p.amount} /></span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <Field label={t('amount')} htmlFor="payment-amount" required>
              <CurrencyInput
                id="payment-amount"
                value={payForm.amount}
                onValueChange={(value) => setPayForm((p) => ({ ...p, amount: value }))}
                trailingAddon={tc('currency')}
                required
                autoFocus
              />
            </Field>
            {/* How the money came in, picked before anything else, so nobody has to spell it out in the note. */}
            <Field label={t('paymentMethodQuestion')} hint={t('paymentMethodHint')}>
              <SegmentedControl
                label={t('paymentMethodQuestion')}
                options={paymentMethodOptions}
                value={payForm.payment_method}
                onChange={(method) => setPayForm((p) => ({ ...p, payment_method: method }))}
                size="lg"
              />
            </Field>
            <Field label={t('date')}>
              <DatePicker
                ariaLabel={t('date')}
                value={payForm.date}
                onChange={(value) => setPayForm((previous) => ({ ...previous, date: value }))}
                min={activeDebt.date}
                max={businessToday}
              />
            </Field>
            <NoteField
              guard={payNote}
              id="payment-comment"
              label={t('comment')}
              maxLength={250}
              placeholder={t('paymentCommentPlaceholder')}
              value={payForm.comment}
              onChange={(value) => setPayForm((p) => ({ ...p, comment: value }))}
            />
            {error && <InlineAlert variant="danger">{error}</InlineAlert>}
            {payNote.dialog}
          </form>
        )}
      </Modal>

      {toastElement}
    </div>
  );
}
