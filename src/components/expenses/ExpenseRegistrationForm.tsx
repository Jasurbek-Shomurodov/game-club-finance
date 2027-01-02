'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useReportFormState, type ModalFormProps } from './modalForm';
import { Banknote, HandCoins, PiggyBank, Save } from 'lucide-react';
import { SIDE_ICONS } from '@/components/sideIcons';
import { PAYMENT_METHOD_ICONS } from '@/components/paymentMethodIcons';
import { useClub } from '@/components/layout/DashboardShell';
import {
  Button,
  Checkbox,
  CurrencyInput,
  DatePicker,
  DecimalInput,
  Field,
  InlineAlert,
  LoadErrorAlert,
  NoteField,
  SegmentedControl,
  Skeleton,
  Select,
  useEntryNoteGuard,
} from '@/components/PresentationFoundation';
import { formatCurrency, formatCurrencyInput, formatDecimalInput, parseDecimalInput, formatDollars } from '@/lib/formatters';
import { isExpenseCategoryAllowedForSource, manualExpenseCategoriesFor } from '@/lib/expenseCategories';
import { createClient, mutateFinanceRequest } from '@/lib/supabase/client';
import { fetchExpensePresets } from '@/lib/supabase/expensePresets';
import { expenseAmountFromInput, type ExpensePreset } from '@/lib/calculations/expensePlans';
import { useClubQuery } from '@/lib/useClubQuery';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useBusinessRollover } from '@/lib/useBusinessPeriod';
import { useClosedMonth } from '@/lib/useClosedMonth';
import { useCollectedDay } from '@/lib/useCollectedDay';
import { defaultPaymentMethod, dollarExpenseAmount, expensePaymentMethods, spendablePaymentMethods } from '@/lib/paymentMethods';
import { cn } from '@/lib/utils';
import { canAccessFeature } from '@/lib/permissions';
import { isDayTillSource } from '@/lib/calculations/expenseMoneySource';
import { autoMoneySourceMove, barTillShortKey, moneySourceHeld, suggestedMoneySource } from '@/lib/calculations/moneySourceHeld';
import { useMoneySourceHoldings } from '@/lib/useMoneySourceHoldings';
import type { ExpensePaymentMethod } from '@/types';

// The reserve is the owner's own money, apart from Game Club and Bar: it holds sums and dollars only (155).
// Collected is Game Club money a collector took out of the till (169): offered to collectors and owners.
// Collected bar money is the bar's cash a collector took (201): offered to them while it holds money.
const PAYMENT_SOURCES = ['game_club', 'collected', 'bar', 'collected_bar', 'reserve'] as const;
type PaymentSource = (typeof PAYMENT_SOURCES)[number];
/** The reserve's sums in the method picker; the API stores them in cash, since the reserve has no methods. */
const RESERVE_SUMS: ExpensePaymentMethod = 'cash';

const SOURCE_ICONS: Record<PaymentSource, React.ReactNode> = {
  // The app-wide business icons: the club's PCs and the bar's bag.
  game_club: <SIDE_ICONS.gameClub size={16} aria-hidden="true" />,
  bar: <SIDE_ICONS.bar size={16} aria-hidden="true" />,
  reserve: <PiggyBank size={16} aria-hidden="true" />,
  collected: <HandCoins size={16} aria-hidden="true" />,
  collected_bar: <HandCoins size={16} aria-hidden="true" />,
};

/** The side a source's money belongs to, for categories: collected money is its side's (Game Club's, or the bar's). */
const categorySource = (source: PaymentSource): 'game_club' | 'bar' | 'reserve' => (
  source === 'collected' ? 'game_club' : source === 'collected_bar' ? 'bar' : source
);
/** Whether a source pays from collected money (169, 201). */
const isCollectedSource = (source: PaymentSource) => source === 'collected' || source === 'collected_bar';

interface ExpenseRegistrationFormProps extends ModalFormProps {
  onSaved?: () => void | Promise<void>;
  /** Start on "Paid From: Reserve". */
  defaultFromReserve?: boolean;
  /** Start on "Paid From: Collected" (169). Only for whoever may pay from it: owners and the `collection` feature. */
  defaultFromCollected?: boolean;
  /** With `defaultFromCollected`: start on collected bar money (201) instead of Game Club's. */
  defaultCollectedSide?: 'game_club' | 'bar';
}

const EXPENSE_ERROR_KEYS: Record<string, string> = {
  UNAUTHORIZED: 'unauthorized',
  INVALID_REQUEST: 'invalidRequest',
  FORBIDDEN: 'forbidden',
  PAYMENT_METHOD_DISABLED: 'paymentMethodDisabled',
  CHECK_FAILED: 'checkFailed',
  REQUEST_CONFLICT: 'requestConflict',
  INVALID_VALUES: 'invalidValues',
  NOT_FOUND: 'notFound',
  PRESET_UNAVAILABLE: 'presetUnavailable',
  INSUFFICIENT_BALANCE: 'insufficientBalance',
  RESERVE_INSUFFICIENT: 'reserveInsufficient',
  COLLECTED_INSUFFICIENT: 'collectedInsufficient',
  DOLLAR_COST_UNKNOWN: 'dollarCostUnknown',
  SERVER_ERROR: 'serverError',
};

export default function ExpenseRegistrationForm({
  onSaved,
  defaultFromReserve = false,
  defaultFromCollected = false,
  defaultCollectedSide = 'game_club',
  formId,
  onFormState,
}: ExpenseRegistrationFormProps) {
  const t = useTranslations('expenses');
  const tc = useTranslations('common');
  const { selectedClubId, businessDayStartHour, enabledPaymentMethods, role, featureAccess } = useClub();
  const isOwner = role === 'owner';
  // Terminal money is the owner's to spend (262): anyone else is not offered it.
  const spendableMethods = useMemo(() => spendablePaymentMethods(enabledPaymentMethods, isOwner), [enabledPaymentMethods, isOwner]);
  // Whoever collects money can also pay from it (169).
  const canPayFromCollected = isOwner || canAccessFeature(role, featureAccess, 'collection');
  const businessToday = useBusinessToday(businessDayStartHour);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const note = useEntryNoteGuard();
  // Blocks a second submit before the `saving` state re-renders the button.
  const submitPending = useRef(false);
  // One id per expense being entered: a retry after a lost response reuses it,
  // so the server stores the expense once. A fresh id after each success.
  const requestId = useRef<string | null>(null);
  // The user picked "Paid from", a method or a plan themselves (or the alert's switch): the form no
  // longer moves to where the money is on its own (REP-R91) until a save succeeds or the club changes.
  const sourceTouched = useRef(false);
  const emptyForm = useCallback(() => ({
    date: businessToday,
    amount: '',
    category: '',
    payment_method: defaultPaymentMethod(spendableMethods) as ExpensePaymentMethod,
    payment_source: (defaultFromReserve ? 'reserve'
      : defaultFromCollected ? (defaultCollectedSide === 'bar' ? 'collected_bar' : 'collected')
      : 'game_club') as PaymentSource,
    comment: '',
    preset_id: '',
    // The UZS account's "Price in dollars" converter: it only fills the sums, nothing about dollars is saved.
    price_in_dollars: false,
    price_dollars: '',
    price_rate: '',
  }), [businessToday, defaultCollectedSide, defaultFromCollected, defaultFromReserve, spendableMethods]);
  const [form, setForm] = useState(emptyForm);
  // A date whose money was collected is closed (097); say so before saving.
  const collectedDay = useCollectedDay(selectedClubId, form.date);
  // A month an owner closed takes no expense from any source (278).
  const monthClosed = useClosedMonth(selectedClubId, form.date);

  // The club's planned expenses: picking one fills its category and money
  // source; the amount is still entered by hand. Hidden before migration 091.
  const loadPresets = useCallback(async (): Promise<ExpensePreset[]> => {
    if (!selectedClubId) return [];
    const { presets } = await fetchExpensePresets(createClient(), selectedClubId);
    return presets.filter((preset) => !preset.archived_at);
  }, [selectedClubId]);
  const presetQuery = useClubQuery<ExpensePreset[]>(loadPresets, []);
  const presets = presetQuery.data;
  const selectedPreset = presets.find((preset) => preset.id === form.preset_id) ?? null;

  // What each method still holds for the expense's month (125): the same
  // "left" as the Reports cards; dollars are every dollar still held. Owners
  // can spend the reserve's sums (136, one pot since 155); its dollars are
  // anyone's dollar expenses (143). What the till and collected money can pay
  // per method on the expense's day (169). Before each migration (null) nothing is limited.
  const sourceHoldings = useMoneySourceHoldings({ clubId: selectedClubId, date: form.date, isOwner });
  const { methodBalances: balanceQuery, reserve: reserveQuery, collected: collectedQuery } = sourceHoldings;
  const reserve = reserveQuery.data;
  const onReserve = form.payment_source === 'reserve';
  const onCollected = isCollectedSource(form.payment_source);
  // Only the day's tills are closed with it: the reserve (199) and collected money (277) can still pay on that day.
  const dayClosed = collectedDay && isDayTillSource(form.payment_source);
  // Whoever may pay from collected money is told that it still can.
  const dayClosedMessage = canPayFromCollected ? t('dayClosedTill') : tc('dayClosed');
  const closedMessage = monthClosed ? tc('monthClosed') : dayClosed ? dayClosedMessage : undefined;
  // Collected bar money (201) is offered while it holds something on the day, or once chosen.
  const sources = PAYMENT_SOURCES.filter((source) => {
    if (isCollectedSource(source) && !canPayFromCollected) return false;
    if (source === 'collected_bar') return form.payment_source === source || (collectedQuery.data?.bar.collectedSpendable ?? 0) > 0;
    return true;
  });
  // Dollars are shown wherever the club has them, but always as the reserve's.
  const dollarsHeld = balanceQuery.data?.balances.usd ?? null;

  /** What the source offers: the reserve holds sums (owners) and dollars; collected bar money is cash (201). */
  const methodsFor = useCallback((source: PaymentSource): ExpensePaymentMethod[] => (source === 'reserve'
    ? [...(isOwner ? [RESERVE_SUMS] : []), 'usd']
    : source === 'collected_bar'
      ? ['cash']
      : expensePaymentMethods(spendableMethods, categorySource(source) as 'game_club' | 'bar').filter((method) => method !== 'usd')
  ), [isOwner, spendableMethods]);
  const paymentMethods = methodsFor(form.payment_source);

  /**
   * What each offered method still holds, or null when it is not known (before
   * migration 125). Game Club money is what is left for the month and still in
   * the till on the expense's day, Bar money the whole bar till whatever the
   * method: the database refuses an expense that would leave either till
   * negative on any day (169, 255).
   */
  function heldBy(method: ExpensePaymentMethod): number | null {
    return moneySourceHeld(form.payment_source, method, sourceHoldings.holdings);
  }
  const showsBalances = paymentMethods.some((method) => heldBy(method) !== null);

  // Paid from the USD account: the amount is in dollars only. The database counts
  // them in expenses at what the dollars cost (184); no rate is asked.
  const paysInDollars = onReserve && form.payment_method === 'usd';
  const fromReserve = onReserve && !paysInDollars;
  // A chosen plan's monthly amount is the amount's placeholder and its value when left empty.
  // It is in sums, so it does not apply to dollars.
  const plannedAmount = !paysInDollars && selectedPreset && selectedPreset.monthly_amount > 0 ? selectedPreset.monthly_amount : null;
  const usdAmount = paysInDollars ? parseDecimalInput(form.amount) : 0;
  // A preview only: the database sets the sums when it saves the expense.
  const usdCostRate = balanceQuery.data?.usdCostRate ?? null;
  const countedInSums = paysInDollars && usdCostRate !== null ? dollarExpenseAmount(usdAmount, usdCostRate) : null;
  const available = heldBy(form.payment_method);
  // Where the money is when the chosen source and method hold nothing (REP-R91, the salary form's
  // SAL-R79 through the same rule): usually a closed day, whose till money went into collected money.
  // Never the reserve, never collected money for a member who may not pay from it. Nothing is suggested
  // while a figure is loading or re-read after a save, so it never acts on old balances.
  const suggestion = sourceHoldings.loading || sourceHoldings.refreshing ? null : suggestedMoneySource({
    offered: sources,
    current: { source: form.payment_source, method: form.payment_method },
    methodsOf: methodsFor,
    heldOf: (source, method) => moneySourceHeld(source, method, sourceHoldings.holdings),
  });
  const enteredAmount = paysInDollars ? usdAmount : expenseAmountFromInput(form.amount, plannedAmount) ?? 0;
  const overBalance = available !== null && enteredAmount > 0 && enteredAmount > available;
  // Dollars held whose sums cost is used up (sold for more than they all cost): the
  // database cannot price a USD-account expense and refuses it (184, dollar_cost_unknown).
  const dollarCostUnknown = paysInDollars && dollarsHeld !== null && dollarsHeld > 0 && usdCostRate === null;
  // A UZS-account purchase priced in dollars: dollars × the typed rate fill the sums,
  // which stay editable and are what is saved and checked against the account.
  const convertsDollars = fromReserve && form.price_in_dollars;
  const priceRateMissing = convertsDollars && parseDecimalInput(form.price_dollars) > 0 && !(parseDecimalInput(form.price_rate) > 0);

  function methodMoney(method: ExpensePaymentMethod, amount: number): string {
    return method === 'usd'
      ? formatDollars(amount)
      : `${formatCurrency(amount)} ${tc('currency')}`;
  }

  // When the business day rolls over, a date still on the old day moves to the
  // new one; a date the user picked deliberately is kept.
  useBusinessRollover(businessToday, (previousToday, nextToday) => {
    // A moved date is a different expense, not a retry of the last attempt.
    if (form.date === previousToday) requestId.current = null;
    setForm((current) => (current.date === previousToday ? { ...current, date: nextToday } : current));
  });

  // A payment method the source does not offer falls back to the source's first one.
  useEffect(() => {
    setForm((current) => {
      const offered = methodsFor(current.payment_source);
      return offered.includes(current.payment_method) || offered.length === 0
        ? current
        : { ...current, payment_method: offered[0] };
    });
  }, [methodsFor, form.payment_source]);

  // A half-filled form belongs to the club it was started for: clear it when
  // the user switches clubs so it cannot be saved into the new club.
  const previousClubId = useRef(selectedClubId);
  useEffect(() => {
    if (previousClubId.current === selectedClubId) return;
    previousClubId.current = selectedClubId;
    setError('');
    sourceTouched.current = false;
    // The emptied form is a new request: nothing of the old club's attempt is left to retry.
    requestId.current = null;
    setForm(emptyForm());
  }, [emptyForm, selectedClubId]);

  // Stable API error codes → translated text; anything unknown is a generic save error.
  function expenseErrorMessage(code: string | null): string {
    // The bar till: say how its sales get into it (255).
    if (code === 'INSUFFICIENT_BALANCE' && form.payment_source === 'bar') return t(barTillShortKey(canPayFromCollected));
    // The month or the day was closed meanwhile.
    if (code === 'MONTH_CLOSED') return tc('monthClosed');
    if (code === 'DAY_COLLECTED') return dayClosedMessage;
    if (code === 'TERMINAL_OWNER_ONLY') return tc('terminalOwnerOnly');
    if (code === 'BAR_MONEY_ONLY') return tc('barMoneyOnly');
    const key = code ? EXPENSE_ERROR_KEYS[code] : undefined;
    return key ? t(`errors.${key}`) : t('saveError');
  }

  /** A source and method together, as the user's own choice of either would set them. */
  function chooseMoneySource(source: PaymentSource, method: ExpensePaymentMethod) {
    set('payment_source', source);
    set('payment_method', method);
  }

  /** The alert's switch: the user's own choice from then on. */
  function switchToSuggestion() {
    if (!suggestion?.offered) return;
    sourceTouched.current = true;
    chooseMoneySource(suggestion.source, suggestion.method);
  }

  function set<K extends keyof typeof form>(field: K, value: (typeof form)[K]) {
    // Edited values are a different expense, not a retry of the last attempt.
    requestId.current = null;
    setError('');
    setForm((current) => {
      const next = { ...current, [field]: value };
      // A new source starts on its own first method, so the reserve opens on its sums.
      if (field === 'payment_source' && value !== current.payment_source) {
        const offered = methodsFor(next.payment_source);
        if (!offered.includes(next.payment_method) || next.payment_source === 'reserve') next.payment_method = offered[0] ?? next.payment_method;
        // Bar money pays only for cleaning and food/drinks, so a category the new source does not offer is cleared.
        if (!current.preset_id && !isExpenseCategoryAllowedForSource(next.category, categorySource(next.payment_source))) next.category = '';
      }
      // Leaving dollars for sums: sum amounts are whole, so show what will be saved.
      if (current.payment_method === 'usd' && next.payment_method !== 'usd') next.amount = formatCurrencyInput(current.amount);
      // Another source or account hides the dollar converter; the sums stay as they are.
      if (next.payment_source !== current.payment_source || next.payment_method !== current.payment_method) {
        next.price_in_dollars = false;
        next.price_dollars = '';
        next.price_rate = '';
      }
      // The converter fills the sums with dollars × rate; the sums can still be edited afterwards.
      if (field === 'price_dollars' || field === 'price_rate') {
        const sums = dollarExpenseAmount(parseDecimalInput(next.price_dollars), parseDecimalInput(next.price_rate));
        next.amount = sums === null ? '' : formatCurrencyInput(sums);
      }
      return next;
    });
  }

  // Until the user picks "Paid from", a method or a plan themselves, the form moves to where the money
  // is: when the balances are first read, and again after a new date, a successful save or a club
  // switch. Never while saving, and never after an attempt with the current request (a refused or lost
  // save keeps its request id for the retry): then only the alert and its button show.
  const autoSource = suggestion?.offered ? suggestion.source : null;
  const autoMethod = suggestion?.offered ? suggestion.method : null;
  useEffect(() => {
    if (autoSource === null || autoMethod === null) return;
    const move = autoMoneySourceMove(
      { source: autoSource, method: autoMethod, offered: true },
      // A request id exists only once an attempt was sent with it (`handleSubmit`); an edit or a success clears it.
      { touched: sourceTouched.current, busy: saving, requestSent: requestId.current !== null },
    );
    if (move) chooseMoneySource(move.source, move.method);
    // `chooseMoneySource` only queues state updates through `set`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoMethod, autoSource, saving]);

  /** Turning the converter on starts its rate from the club's latest dollar exchange; off leaves the sums alone. */
  function togglePriceInDollars(on: boolean) {
    setError('');
    const lastRate = balanceQuery.data?.usdRate ?? null;
    setForm((current) => ({
      ...current,
      price_in_dollars: on,
      price_dollars: '',
      price_rate: on && lastRate !== null && lastRate > 0 ? formatDecimalInput(lastRate) : '',
    }));
  }

  function choosePreset(presetId: string) {
    // A plan sets its own side and usual method: the user's choice.
    sourceTouched.current = true;
    requestId.current = null;
    const preset = presets.find((item) => item.id === presetId);
    setForm((current) => (preset
      ? {
        ...current,
        preset_id: preset.id,
        category: preset.category,
        // A plan paid from the reserve stays on the reserve; its side is still the plan's.
        payment_source: current.payment_source === 'reserve' ? 'reserve'
          : current.payment_source === 'collected' && preset.payment_source === 'game_club' ? 'collected'
          : current.payment_source === 'collected_bar' && preset.payment_source === 'bar' ? 'collected_bar'
          : preset.payment_source,
        // The plan's usual method is a default the person can still change.
        ...(preset.payment_method && spendableMethods.includes(preset.payment_method)
          && (preset.payment_source !== 'bar' || preset.payment_method === 'cash')
          ? { payment_method: preset.payment_method }
          : {}),
      }
      : { ...current, preset_id: '' }));
  }

  function categoryLabel(category: string): string {
    return t(`categories.${category}`);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitPending.current) return;
    const amount = paysInDollars ? usdAmount : expenseAmountFromInput(form.amount, plannedAmount);
    const category = form.category;

    if (!selectedClubId) {
      setError(tc('error'));
      return;
    }
    // Dollars without a rate would leave the sums empty, and a plan's amount would be saved instead.
    if (priceRateMissing) {
      setError(t('usdRateRequired'));
      return;
    }
    if (!amount || amount <= 0) {
      setError(tc('invalidAmount'));
      return;
    }
    if (overBalance) {
      setError(expenseErrorMessage('INSUFFICIENT_BALANCE'));
      return;
    }
    if (dollarCostUnknown) {
      setError(t('errors.dollarCostUnknown'));
      return;
    }
    if (!category) {
      setError(tc('required'));
      return;
    }
    if (!paymentMethods.includes(form.payment_method)) {
      setError(t('paymentMethodUnavailable'));
      return;
    }
    if (form.date > businessToday) {
      setError(t('futureDateError'));
      return;
    }
    if (closedMessage) {
      setError(closedMessage);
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
      const response = await mutateFinanceRequest('/api/expenses', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: (requestId.current ??= crypto.randomUUID()),
          clubId: selectedClubId,
          date: form.date,
          // A USD-account expense sends its dollars only; the database counts them in sums.
          ...(paysInDollars ? { usdAmount } : { amount }),
          category,
          paymentMethod: form.payment_method,
          // The row still lives on a side: the plan's, or Game Club's. The reserve pays it either way.
          paymentSource: onReserve ? selectedPreset?.payment_source ?? 'game_club' : categorySource(form.payment_source),
          comment: form.comment.trim() || null,
          presetId: selectedPreset?.id ?? null,
          ...(fromReserve ? { fromReserve: true } : {}),
          ...(onCollected ? { fromCollected: true } : {}),
        }),
      });

      if (!response.ok) {
        const body = await response.json().catch(() => null) as { code?: unknown } | null;
        const code = typeof body?.code === 'string' ? body.code : null;
        if (code === 'NOTE_REQUIRED') {
          note.reject(form.comment);
          return;
        }
        setError(expenseErrorMessage(code));
        // Money was spent meanwhile: show what is left now.
        if (code === 'INSUFFICIENT_BALANCE' || code === 'DOLLAR_COST_UNKNOWN') void balanceQuery.reload({ silent: true });
        // The till limit comes from the same read as collected money.
        if (code === 'INSUFFICIENT_BALANCE') void collectedQuery.reload({ silent: true });
        if (code === 'RESERVE_INSUFFICIENT') void reserveQuery.reload({ silent: true });
        if (code === 'COLLECTED_INSUFFICIENT') void collectedQuery.reload({ silent: true });
        // The plan was archived or changed meanwhile: drop it and show the current list.
        if (code === 'PRESET_UNAVAILABLE') {
          requestId.current = null;
          setForm((current) => ({ ...current, preset_id: '' }));
          void presetQuery.reload({ silent: true });
        }
        return;
      }

      saved = true;
      requestId.current = null;
      note.reset();
      // The inline form stays mounted between expenses; keep its plans and balances current.
      void presetQuery.reload({ silent: true });
      void sourceHoldings.reload({ silent: true });
      // The form starts over on its default source, so it may move to where the money is again.
      sourceTouched.current = false;
      setForm(emptyForm());
    } catch {
      setError(t('saveError'));
    } finally {
      submitPending.current = false;
      setSaving(false);
    }
    if (saved) await onSaved?.();
  }

  const methodIcon = (method: ExpensePaymentMethod) => {
    if (onReserve && method !== 'usd') return <Banknote size={16} aria-hidden="true" />;
    const Icon = PAYMENT_METHOD_ICONS[method];
    return <Icon size={16} aria-hidden="true" />;
  };

  /** A method's name, with what it still holds underneath when the source is limited. */
  function methodLabel(method: ExpensePaymentMethod) {
    const name = onReserve ? t(method === 'usd' ? 'reserveMethods.usd' : 'reserveMethods.sums') : tc(`paymentMethods.${method}`);
    const balance = heldBy(method);
    if (balance === null) return name;
    return (
      <span className="flex flex-col items-start leading-tight">
        <span>{name}</span>
        <span className={cn('text-xs font-normal tabular-nums', balance <= 0 ? 'text-danger-600' : 'opacity-80')}>
          {methodMoney(method, balance)}
        </span>
      </span>
    );
  }

  const availableAddon = available === null ? null : (
    <span className={cn('ml-auto text-xs font-normal tabular-nums', overBalance || available <= 0 ? 'font-semibold text-danger-600' : 'text-gray-500')}>
      {t('availableAmount', { amount: methodMoney(form.payment_method, available) })}
    </span>
  );
  const overBalanceError = !overBalance || available === null ? undefined
    : form.payment_source === 'bar' ? t(barTillShortKey(canPayFromCollected))
    : t('overBalance', { amount: methodMoney(form.payment_method, available) });

  const methodHint = onCollected ? t('collectedBalancesHelp')
    : !showsBalances ? undefined
    : form.payment_source === 'game_club' ? t('balancesHelp')
    : form.payment_source === 'bar' ? t('barTillHint') : undefined;
  // Says why Terminal is missing, where the source would offer it to the owner.
  const terminalHint = spendableMethods.length < enabledPaymentMethods.length && !onReserve && categorySource(form.payment_source) !== 'bar'
    ? tc('terminalOwnerOnly') : undefined;

  const submitDisabled = enabledPaymentMethods.length === 0 || closedMessage !== undefined || overBalance || dollarCostUnknown || !form.category;
  useReportFormState(onFormState, saving, submitDisabled);

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-5">
      {error && <InlineAlert variant="danger">{error}</InlineAlert>}
      {enabledPaymentMethods.length === 0 && <InlineAlert variant="warning">{t('paymentMethodUnavailable')}</InlineAlert>}

      {presetQuery.loading && presets.length === 0 && (
        <div role="status" aria-label={tc('loading')} aria-busy="true" className="space-y-2">
          <Skeleton className="h-4 w-32" />
          <div className="flex flex-wrap gap-2">
            {['w-32', 'w-20', 'w-24', 'w-20'].map((width, index) => (
              <Skeleton key={index} className={`h-10 rounded-full ${width}`} />
            ))}
          </div>
          <Skeleton className="h-3 w-64 max-w-full" />
        </div>
      )}

      {/* Without this the plans just vanish, and a payment saved now can never be linked to one. */}
      {presetQuery.error && (
        <LoadErrorAlert retrying={presetQuery.loading} onRetry={() => void presetQuery.reload()}>
          {t('presetLoadError')}
        </LoadErrorAlert>
      )}

      {presets.length > 0 && (
        <Field label={t('preset')} hint={selectedPreset
          ? t('presetPlanned', { amount: formatCurrency(selectedPreset.monthly_amount), currency: tc('currency') })
          : t('presetHelp')}
        >
          <SegmentedControl
            variant="chips"
            label={t('preset')}
            value={form.preset_id}
            onChange={choosePreset}
            options={[
              { value: '', label: t('presetNone') },
              ...presets.map((preset) => ({ value: preset.id, label: preset.name })),
            ]}
          />
        </Field>
      )}

      {/* Where the money comes from decides what can be spent, so it is chosen before the amount. */}
      <Field
        label={t('paymentSource')}
        hint={onReserve ? (isOwner && reserve && reserve.sums <= 0 ? t('reserveEmptyHint') : t('reserveHint'))
          : form.payment_source === 'collected_bar' ? t('collectedBarHint')
          : onCollected ? t('collectedHint') : undefined}
      >
        <SegmentedControl
          variant="soft"
          label={t('paymentSource')}
          value={form.payment_source}
          onChange={(source) => {
            sourceTouched.current = true;
            set('payment_source', source);
          }}
          columns={sources.length > 3 ? 2 : 3}
          options={sources.map((source) => ({
            value: source,
            label: t(`paymentSources.${source}`),
            icon: SOURCE_ICONS[source],
            // A plan keeps its own side, but the reserve can still pay it.
            disabled: selectedPreset !== null && source !== 'reserve' && categorySource(source) !== selectedPreset.payment_source,
          }))}
        />
      </Field>

      {/* The reserve holds two accounts, a UZS one and a USD one, rather than payment methods. */}
      <Field label={onReserve ? t('reserveAccount') : t('paymentMethod')} hint={[methodHint, terminalHint].filter(Boolean).join(' ') || undefined}>
        {balanceQuery.error && categorySource(form.payment_source) !== 'bar' && (
          <LoadErrorAlert className="mb-2" retrying={balanceQuery.loading} onRetry={() => void balanceQuery.reload()}>
            {t('balancesLoadError')}
          </LoadErrorAlert>
        )}
        <SegmentedControl
          label={onReserve ? t('reserveAccount') : t('paymentMethod')}
          value={form.payment_method}
          onChange={(method) => {
            sourceTouched.current = true;
            set('payment_method', method);
          }}
          // Three or more labels do not fit one row on a phone.
          columns={paymentMethods.length > 2 ? 2 : undefined}
          size={showsBalances ? 'lg' : 'md'}
          options={paymentMethods.map((method) => ({
            value: method,
            label: methodLabel(method),
            icon: methodIcon(method),
          }))}
        />
      </Field>

      {paysInDollars ? (
        <Field
          label={t('usdAmount')}
          htmlFor="expense-amount"
          required
          labelAddon={availableAddon}
          error={overBalanceError ?? (dollarCostUnknown ? t('errors.dollarCostUnknown') : undefined)}
          hint={countedInSums === null ? undefined : t('usdInSums', { amount: formatCurrency(countedInSums), currency: tc('currency') })}
        >
          <DecimalInput
            id="expense-amount"
            controlSize="lg"
            autoFocus
            required
            value={form.amount}
            onValueChange={(value) => set('amount', value)}
            trailingAddon="$"
          />
        </Field>
      ) : (
        <div className="space-y-3">
          <Field label={t('amount')} htmlFor="expense-amount" required={plannedAmount === null} labelAddon={availableAddon} error={overBalanceError}>
            <CurrencyInput
              id="expense-amount"
              controlSize="lg"
              autoFocus
              required={plannedAmount === null}
              placeholder={plannedAmount === null ? undefined : formatCurrency(plannedAmount)}
              value={form.amount}
              onValueChange={(value) => set('amount', value)}
              trailingAddon={tc('currency')}
            />
          </Field>
          {suggestion && (
            <InlineAlert
              variant="info"
              size="sm"
              action={suggestion.offered ? (
                <Button type="button" size="sm" variant="outline" onClick={switchToSuggestion}>{t('heldElsewhereSwitch')}</Button>
              ) : undefined}
            >
              {suggestion.offered
                ? t('heldElsewhere', { source: t(`paymentSources.${suggestion.source}`), method: tc(`paymentMethods.${suggestion.method}`), amount: methodMoney(suggestion.method, suggestion.held) })
                : t('heldCollectedNoAccess')}
            </InlineAlert>
          )}
          {/* Only the UZS account converts: the USD account spends its own dollars at what they cost. */}
          {fromReserve && (
            <Checkbox
              id="expense-price-in-dollars"
              label={t('priceInDollars')}
              description={t('priceInDollarsHint')}
              checked={form.price_in_dollars}
              onChange={(event) => togglePriceInDollars(event.target.checked)}
            />
          )}
          {convertsDollars && (
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('usdAmount')} htmlFor="expense-dollar-price">
                <DecimalInput
                  id="expense-dollar-price"
                  value={form.price_dollars}
                  onValueChange={(value) => set('price_dollars', value)}
                  trailingAddon="$"
                />
              </Field>
              <Field
                label={t('usdRate')}
                htmlFor="expense-dollar-rate"
                hint={t('usdRateHint')}
                error={priceRateMissing ? t('usdRateRequired') : undefined}
              >
                <DecimalInput
                  id="expense-dollar-rate"
                  value={form.price_rate}
                  onValueChange={(value) => set('price_rate', value)}
                  trailingAddon={tc('currency')}
                />
              </Field>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label={t('date')} error={closedMessage}>
          <DatePicker ariaLabel={t('date')} value={form.date} max={businessToday} onChange={(value) => set('date', value)} />
        </Field>
        <Field label={t('category')} htmlFor="expense-category" required>
          <Select id="expense-category" required disabled={selectedPreset !== null} value={form.category} onChange={(event) => set('category', event.target.value)}>
            <option value="" disabled>{t('selectCategory')}</option>
            {/* Bar money offers only cleaning and food/drinks; a chosen plan always shows its own category. */}
            {[...new Set([...manualExpenseCategoriesFor(categorySource(form.payment_source)), ...(selectedPreset ? [selectedPreset.category] : [])])].map((category) => (
              <option key={category} value={category}>{categoryLabel(category)}</option>
            ))}
          </Select>
        </Field>
      </div>

      <NoteField
        guard={note}
        id="expense-comment"
        label={t('comment')}
        value={form.comment}
        onChange={(value) => set('comment', value)}
        placeholder={t('commentPlaceholder')}
        maxLength={300}
      />

      {/* In a dialog the Save button is in its footer (useModalForm). */}
      {!formId && (
        <Button
          type="submit"
          size="lg"
          fullWidth
          disabled={submitDisabled}
          loading={saving}
          loadingLabel={tc('saving')}
          icon={<Save size={18} aria-hidden="true" />}
        >
          {t('submit')}
        </Button>
      )}
      {note.dialog}
    </form>
  );
}
