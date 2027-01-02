'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useModalForm, useReportFormState, type ModalFormProps } from '@/components/expenses/modalForm';
import { ArrowRightLeft, CircleDollarSign, type LucideIcon } from 'lucide-react';
import { PAYMENT_METHOD_ICONS } from '@/components/paymentMethodIcons';
import { useClub } from '@/components/layout/DashboardShell';
import {
  Button,
  CurrencyInput,
  DatePicker,
  DecimalInput,
  Field,
  InlineAlert,
  NoteField,
  SegmentedControl,
  useEntryNoteGuard,
  Modal,
} from '@/components/PresentationFoundation';
import { formatCurrency, formatCurrencyInput, formatDecimalInput, formatDollars, parseCurrencyInput, parseDecimalInput } from '@/lib/formatters';
import { wholeSumLimit } from '@/lib/withdrawalInput';
import {
  exchangeNeedsRate,
  exchangeReceivedAmount,
  type ExchangeMethod,
} from '@/lib/calculations/moneyExchanges';
import { tillSpendableAmount, type CollectionBalances } from '@/lib/calculations/collectedMoney';
import { spendablePaymentMethods } from '@/lib/paymentMethods';
import { createClient, mutateFinanceRequest } from '@/lib/supabase/client';
import { fetchExpenseMethodBalances, type ExpenseMethodBalances } from '@/lib/supabase/expenseBalances';
import { fetchCollectionBalances } from '@/lib/supabase/moneyCollections';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useBusinessRollover } from '@/lib/useBusinessPeriod';
import { useClosedMonth } from '@/lib/useClosedMonth';
import { useCollectedDay } from '@/lib/useCollectedDay';
import { useClubQuery } from '@/lib/useClubQuery';

interface ExchangeFormProps extends ModalFormProps {
  onSaved?: () => void | Promise<void>;
}

const ERROR_KEYS: Record<string, string> = {
  UNAUTHORIZED: 'unauthorized',
  INVALID_REQUEST: 'invalidRequest',
  FORBIDDEN: 'forbidden',
  PAYMENT_METHOD_DISABLED: 'paymentMethodDisabled',
  REQUEST_CONFLICT: 'requestConflict',
  NOT_AVAILABLE: 'notAvailable',
  INSUFFICIENT_BALANCE: 'insufficientBalance',
};

const METHOD_ICONS: Record<ExchangeMethod, LucideIcon> = { ...PAYMENT_METHOD_ICONS, usd: CircleDollarSign };

/** Moves Game Club money between payment methods, or into and out of dollars at a typed rate. */
export default function ExchangeForm({ onSaved, formId, onFormState }: ExchangeFormProps) {
  const t = useTranslations('exchanges');
  const tc = useTranslations('common');
  const { selectedClubId, businessDayStartHour, enabledPaymentMethods, role } = useClub();
  const businessToday = useBusinessToday(businessDayStartHour);
  const methods: ExchangeMethod[] = [...enabledPaymentMethods, 'usd'];
  // Terminal money is the owner's to spend (262): anyone else may exchange into it, not out of it.
  const fromMethods = spendablePaymentMethods(methods, role === 'owner');
  const emptyForm = () => ({
    date: businessToday,
    from: fromMethods[0] ?? 'cash',
    // A club with Terminal alone leaves a member only dollars to give: what they get is then Terminal.
    to: fromMethods[1] ?? methods.find((method) => method !== fromMethods[0]) ?? 'usd',
    amount: '',
    rate: '',
    comment: '',
  });
  const [form, setForm] = useState(emptyForm);
  // What each method holds for the exchange's month: the same balance the
  // database enforces (125, 144). Dollars are every dollar still held. Before
  // migration 125 (null) nothing is limited here.
  const loadBalances = useCallback(async (): Promise<ExpenseMethodBalances | null> => (
    selectedClubId ? fetchExpenseMethodBalances(createClient(), selectedClubId, form.date) : null
  ), [form.date, selectedClubId]);
  const balanceQuery = useClubQuery<ExpenseMethodBalances | null>(loadBalances, null);
  const balances = balanceQuery.loading ? null : balanceQuery.data?.balances ?? null;
  // What the till holds per method on the exchange's day (169): the database
  // refuses an exchange that leaves the till negative on any day, and money
  // already collected is no longer in it. Null before the migration.
  const loadTill = useCallback(async (): Promise<CollectionBalances | null> => (
    selectedClubId ? fetchCollectionBalances(createClient(), selectedClubId, form.date) : null
  ), [form.date, selectedClubId]);
  const tillQuery = useClubQuery<CollectionBalances | null>(loadTill, null);
  /**
   * What the "from" method can give: the month's money left, capped by the
   * till on the date. Unknown until both reads land, so the limit never shrinks
   * under a typed amount. Sums are offered in whole sums, rounded down; dollars
   * keep their cents.
   */
  const availableFor = (method: ExchangeMethod): number | null => {
    if (!balances || tillQuery.loading) return null;
    const held = tillSpendableAmount(balances[method], tillQuery.data, method);
    return held === null || method === 'usd' ? held : wholeSumLimit(held);
  };
  // A date whose money was collected is closed (097); say so before saving.
  const monthClosed = useClosedMonth(selectedClubId, form.date);
  const dayClosed = useCollectedDay(selectedClubId, form.date);
  // The month is named first: reopening its closed day would not help.
  const closedText = monthClosed ? tc('monthClosed') : dayClosed ? tc('dayClosed') : undefined;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const note = useEntryNoteGuard();
  const submitPending = useRef(false);
  // One id per exchange being entered, so a retried submit is stored once.
  const requestId = useRef<string | null>(null);

  useBusinessRollover(businessToday, (previousToday, nextToday) => {
    // A moved date is a different exchange, not a retry of the last attempt.
    if (form.date === previousToday) requestId.current = null;
    setForm((current) => (current.date === previousToday ? { ...current, date: nextToday } : current));
  });

  // A half-filled exchange belongs to the club it was started for.
  const previousClubId = useRef(selectedClubId);
  useEffect(() => {
    if (previousClubId.current === selectedClubId) return;
    previousClubId.current = selectedClubId;
    requestId.current = null;
    setError('');
    setForm(emptyForm());
    // emptyForm reads the current club's methods and business date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedClubId]);

  function set<K extends keyof typeof form>(field: K, value: (typeof form)[K]) {
    requestId.current = null;
    setForm((current) => {
      const next = { ...current, [field]: value };
      // Picking the method on the other side swaps them instead of making both equal.
      if (field === 'from' && value === current.to) next.to = current.from;
      if (field === 'to' && value === current.from) {
        // The swap never puts a method on "from" that the member may not spend; with no other one, nothing changes.
        const from = fromMethods.includes(current.to) ? current.to : fromMethods.find((method) => method !== value);
        if (!from) return current;
        next.from = from;
      }
      // Leaving dollars for som: som amounts are whole, so show what will be saved.
      if (current.from === 'usd' && next.from !== 'usd') next.amount = formatCurrencyInput(current.amount);
      // The amount cannot exceed what the "from" method holds.
      const held = availableFor(next.from);
      const limit = held === null ? null : Math.max(0, held);
      if (limit !== null && (field === 'amount' || field === 'from')) {
        const typed = next.from === 'usd' ? parseDecimalInput(next.amount) : parseCurrencyInput(next.amount);
        if (typed > limit) next.amount = next.from === 'usd' ? formatDecimalInput(limit) : formatCurrencyInput(limit);
      }
      return next;
    });
  }

  // Dollars keep cents and a rate can be fractional; som amounts are whole.
  const amount = form.from === 'usd' ? parseDecimalInput(form.amount) : parseCurrencyInput(form.amount);
  const needsRate = exchangeNeedsRate(form.from, form.to);
  const rate = needsRate ? parseDecimalInput(form.rate) : null;
  const received = exchangeReceivedAmount(form.from, form.to, amount, rate);
  const availableFrom = availableFor(form.from);
  const nothingAvailable = availableFrom !== null && availableFrom <= 0;
  const formatAmount = (method: ExchangeMethod, value: number) => (
    method === 'usd' ? formatDollars(value) : `${formatCurrency(value)} ${tc('currency')}`
  );
  const optionsOf = (offered: readonly ExchangeMethod[]) => offered.map((method) => {
    const Icon = METHOD_ICONS[method];
    return { value: method, label: t(`methods.${method}`), icon: <Icon size={16} aria-hidden="true" /> };
  });

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitPending.current) return;
    if (!selectedClubId) {
      setError(tc('error'));
      return;
    }
    if (form.from === form.to) {
      setError(t('sameMethod'));
      return;
    }
    if (!amount || amount <= 0) {
      setError(tc('invalidAmount'));
      return;
    }
    if (availableFrom !== null && amount > availableFrom) {
      setError(t('notEnoughMoney', { amount: formatAmount(form.from, Math.max(0, availableFrom)) }));
      return;
    }
    if (needsRate && (!rate || rate <= 0)) {
      setError(t('rateRequired'));
      return;
    }
    if (form.date > businessToday) {
      setError(t('futureDateError'));
      return;
    }
    if (closedText) {
      setError(closedText);
      return;
    }
    if (!note.check(form.comment)) {
      setError('');
      return;
    }

    submitPending.current = true;
    setSaving(true);
    setError('');
    let saved = false;
    try {
      const response = await mutateFinanceRequest('/api/exchanges', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: (requestId.current ??= crypto.randomUUID()),
          clubId: selectedClubId,
          date: form.date,
          from: form.from,
          to: form.to,
          amount,
          rate,
          comment: form.comment.trim() || null,
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { code?: unknown } | null;
        if (body?.code === 'MONTH_CLOSED') {
          setError(tc('monthClosed'));
          return;
        }
        if (body?.code === 'DAY_COLLECTED') {
          setError(tc('dayClosed'));
          return;
        }
        if (body?.code === 'TERMINAL_OWNER_ONLY') {
          setError(tc('terminalOwnerOnly'));
          return;
        }
        if (body?.code === 'NOTE_REQUIRED') {
          note.reject(form.comment);
          return;
        }
        if (body?.code === 'INSUFFICIENT_BALANCE') {
          void balanceQuery.reload({ silent: true });
          void tillQuery.reload({ silent: true });
        }
        const key = typeof body?.code === 'string' ? ERROR_KEYS[body.code] : undefined;
        setError(key ? t(`errors.${key}`) : t('saveError'));
        return;
      }
      saved = true;
      requestId.current = null;
      note.reset();
      setForm(emptyForm());
    } catch {
      setError(t('saveError'));
    } finally {
      submitPending.current = false;
      setSaving(false);
    }
    if (saved) {
      void balanceQuery.reload({ silent: true });
      void tillQuery.reload({ silent: true });
      await onSaved?.();
    }
  }

  useReportFormState(onFormState, saving, closedText !== undefined || nothingAvailable);

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-5">
      {error && <InlineAlert variant="danger">{error}</InlineAlert>}

      <Field label={t('from')} hint={fromMethods.length < methods.length ? tc('terminalOwnerOnly') : undefined}>
        <SegmentedControl label={t('from')} value={form.from} onChange={(method) => set('from', method)} options={optionsOf(fromMethods)} />
      </Field>
      {/* Dollars always land in the reserve (143); its USD account pays dollar expenses. */}
      <Field label={t('to')} hint={form.to === 'usd' ? t('toReserveHint') : undefined}>
        <SegmentedControl label={t('to')} value={form.to} onChange={(method) => set('to', method)} options={optionsOf(methods)} />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          label={t('amount')}
          htmlFor="exchange-amount"
          required
          hint={availableFrom !== null && !nothingAvailable ? t('available', { amount: formatAmount(form.from, availableFrom) }) : undefined}
          error={nothingAvailable ? t('notEnoughMoney', { amount: formatAmount(form.from, 0) }) : undefined}
        >
          {form.from === 'usd' ? (
            <DecimalInput
              id="exchange-amount"
              controlSize="lg"
              autoFocus
              required
              value={form.amount}
              onValueChange={(value) => set('amount', value)}
              trailingAddon="$"
            />
          ) : (
            <CurrencyInput
              id="exchange-amount"
              controlSize="lg"
              autoFocus
              required
              value={form.amount}
              onValueChange={(value) => set('amount', value)}
              trailingAddon={tc('currency')}
            />
          )}
        </Field>
        {needsRate && (
          <Field label={t('rate')} htmlFor="exchange-rate" hint={t('rateHint')} required>
            <DecimalInput
              id="exchange-rate"
              controlSize="lg"
              required
              value={form.rate}
              onValueChange={(value) => set('rate', value)}
              trailingAddon={tc('currency')}
            />
          </Field>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 px-4 py-3 text-sm">
        <span className="text-gray-500">{t('receive')}</span>
        <span className="font-semibold tabular-nums text-gray-900">
          {received === null ? '—' : formatAmount(form.to, received)}
        </span>
      </div>

      <Field label={t('date')} error={closedText}>
        <DatePicker ariaLabel={t('date')} value={form.date} max={businessToday} onChange={(value) => set('date', value)} />
      </Field>

      <NoteField
        guard={note}
        id="exchange-comment"
        label={t('comment')}
        value={form.comment}
        onChange={(value) => set('comment', value)}
        placeholder={t('commentPlaceholder')}
        maxLength={300}
      />

      {/* In a dialog the Save button is in its footer (useModalForm). */}
      {!formId && (
        <Button type="submit" size="lg" fullWidth disabled={closedText !== undefined || nothingAvailable} loading={saving} loadingLabel={tc('saving')} icon={<ArrowRightLeft size={18} aria-hidden="true" />}>
          {t('submit')}
        </Button>
      )}
      {note.dialog}
    </form>
  );
}

/** The exchange form as a dialog: the form in the body, Cancel and Save in the footer. */
export function ExchangeModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const t = useTranslations('exchanges');
  const tr = useTranslations('reports');
  const { formProps, footer, saving } = useModalForm({ submitLabel: t('submit'), icon: <ArrowRightLeft size={18} aria-hidden="true" />, onCancel: onClose });
  return (
    <Modal open={open} onClose={onClose} locked={saving} title={tr('exchangeMoney')} size="xl" footer={footer}>
      <ExchangeForm {...formProps} onSaved={onSaved} />
    </Modal>
  );
}
