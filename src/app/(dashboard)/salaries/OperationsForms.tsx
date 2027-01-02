'use client';

import { useEffect, useMemo, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { useTranslations } from 'next-intl';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { useClub } from '@/components/layout/DashboardShell';
import {
  Button,
  Card,
  Checkbox,
  CurrencyInput,
  DatePicker,
  DecimalInput,
  EmptyState,
  Field,
  InlineAlert,
  Input,
  LoadErrorAlert,
  SectionHeading,
  SegmentedControl,
  Select,
  StatTile,
  Textarea,
} from '@/components/PresentationFoundation';
import { KPI_BASES, salaryBalanceAfterPayment, salaryPaymentCap, settledSalaryBalance, type KpiBasis, type SalaryEmployee } from '@/lib/calculations/salaries';
import { autoMoneySourceMove, barTillShortKey } from '@/lib/calculations/moneySourceHeld';
import { salaryEmployeeFigures, type SalaryEmployeeFigures } from '@/lib/calculations/salaryOverview';
import { formatCurrency, formatYearMonth, parseCurrencyInput } from '@/lib/formatters';
import { spendablePaymentMethods } from '@/lib/paymentMethods';
import { canAccessFeature } from '@/lib/permissions';
import {
  capSalaryPaymentAmount,
  salaryPaymentHeld,
  salaryPaymentLimit,
  salaryPaymentMethods,
  salaryPaymentSources,
  salaryPaymentSuggestion,
  withSalaryPaymentChoice,
  withSalaryPaymentSource,
  type SalaryPaymentSource,
} from '@/lib/salaryPaidFrom';
import { useClosedMonth } from '@/lib/useClosedMonth';
import { useMoneySourceHoldings } from '@/lib/useMoneySourceHoldings';
import { cn } from '@/lib/utils';
import type { EntryPaymentMethod } from '@/types';
import { employeeRoles, KPI_BASIS_LABELS, kpiBasisChange, knownEmployeeRole, useSalaryText, type EntryKind, type SavingTarget, type SetupMode } from './shared';

export interface EmployeeFormState {
  id: string;
  name: string;
  job_title: string;
  date: string;
  salary_type: string;
  amount: string;
  kpi: string;
  kpi_basis: KpiBasis;
  kpi_game_club: boolean;
  kpi_bar: boolean;
  active: boolean;
}

export interface EntryFormState {
  id: string;
  kind: EntryKind;
  amount: string;
  date: string;
  comment: string;
  payment_method: EntryPaymentMethod;
  /** "Paid from": the till (Game Club or Bar money), collected money, or the reserve (migration 212). */
  payment_source: SalaryPaymentSource;
  /** How a loan repayment is paid back (migration 209); read only for that kind. */
  repaid_from: 'salary' | 'owner';
}

export type FormDialog = 'entry' | 'employee';

export interface OperationsFormsProps {
  employees: SalaryEmployee[];
  /** Each employee's salary figures from the salary overview: the balance, and what they owe on loans (209) and bar shortages (215). */
  figures: Record<string, SalaryEmployeeFigures>;
  today: string;
  /** The club's business month (yyyy-MM) the figures' `month` part is of: the overview's month. */
  month: string;
  isOwner: boolean;
  loading: boolean;
  loadError: boolean;
  savingTarget: SavingTarget | null;
  setupMode: SetupMode;
  entrySelected: SalaryEmployee | null;
  selectedEmployee: SalaryEmployee | null;
  employeeForm: EmployeeFormState;
  setEmployeeForm: Dispatch<SetStateAction<EmployeeFormState>>;
  entryForm: EntryFormState;
  setEntryForm: Dispatch<SetStateAction<EntryFormState>>;
  entryError: string;
  employeeError: string;
  onSetupModeChange: (mode: SetupMode) => void;
  onSelectSetupEmployee: (employee: SalaryEmployee | null) => void;
  onOpenEntry: (employee: SalaryEmployee | null, kind: EntryKind) => void;
  onSubmit: (event: FormEvent, dialog: FormDialog) => void;
}

/** Payment/advance/loan/repayment/bonus/fine/absence form for salary editors, and the employee setup form for owners. */
export function OperationsForms(props: OperationsFormsProps) {
  const { isOwner } = props;
  return (
    <div className={cn('grid gap-5 xl:items-start', isOwner && 'xl:grid-cols-2')}>
      <OperationForm {...props} dialog="entry" />
      {isOwner && <OperationForm {...props} dialog="employee" />}
    </div>
  );
}

function OperationForm({
  dialog, employees, figures, today, month, isOwner, loading, loadError, savingTarget, setupMode, entrySelected, selectedEmployee,
  employeeForm, setEmployeeForm, entryForm, setEntryForm, entryError, employeeError,
  onSetupModeChange, onSelectSetupEmployee, onOpenEntry, onSubmit,
}: OperationsFormsProps & { dialog: FormDialog }) {
  const t = useTranslations('salaries');
  const tc = useTranslations('common');
  const tp = useTranslations('expenses');
  const { selectedClubId, enabledPaymentMethods, role, featureAccess } = useClub();
  const { roleLabel, formKindLabel, currency } = useSalaryText();
  const { locale } = useAppLocale();
  // "Paid from" offers what the expense form offers for a salary (212): collected money to whoever may
  // collect (169), collected bar money while it holds something on the day (201), the reserve to owners.
  const canPayFromCollected = isOwner || canAccessFeature(role, featureAccess, 'collection');
  const paysOut = entryForm.kind === 'payment' || entryForm.kind === 'advance' || entryForm.kind === 'loan';
  // What each source holds on the entry's date, read as the expense form reads it (SAL-R75).
  const sourceHoldings = useMoneySourceHoldings({ clubId: selectedClubId, date: entryForm.date, isOwner, enabled: dialog === 'entry' && paysOut });
  // A month an owner closed takes no entry of any kind (278).
  const monthClosed = useClosedMonth(dialog === 'entry' ? selectedClubId : null, entryForm.date);
  const paymentSources = salaryPaymentSources({
    isOwner, canPayFromCollected, collectedBarHeld: sourceHoldings.collected.data?.bar.collectedSpendable ?? null, current: entryForm.payment_source,
    enabledMethods: enabledPaymentMethods,
  });
  // Terminal money is the owner's to spend (262): anyone else is not offered it.
  const spendableMethods = useMemo(() => spendablePaymentMethods(enabledPaymentMethods, isOwner), [enabledPaymentMethods, isOwner]);
  const paymentMethods = salaryPaymentMethods(entryForm.payment_source, spendableMethods);
  // Figures of another date or source never show while a new read is on its way.
  const holdingsKnown = dialog === 'entry' && paysOut && !sourceHoldings.loading;
  const heldIn = (method: EntryPaymentMethod) => (holdingsKnown ? salaryPaymentHeld(entryForm.payment_source, method, sourceHoldings.holdings) : null);
  const limit = holdingsKnown
    ? salaryPaymentLimit(entryForm.payment_source, entryForm.payment_method, parseCurrencyInput(entryForm.amount), sourceHoldings.holdings)
    : { available: null, over: false };
  // Where the money is when the chosen source and method hold nothing (SAL-R79): usually a closed day,
  // whose till money went into collected money. Never the reserve, never collected money for a member
  // who may not pay from it (`offered: false`: the alert then only says it was collected). Nothing is
  // suggested while a figure is loading or re-read after a save, so it never acts on old balances.
  const suggestion = holdingsKnown && !sourceHoldings.refreshing
    ? salaryPaymentSuggestion({
      sources: paymentSources, source: entryForm.payment_source, method: entryForm.payment_method,
      enabledMethods: spendableMethods, holdings: sourceHoldings.holdings,
    })
    : null;
  // The user picked "Paid from" or the method themselves (or the alert's switch): the form no longer
  // moves on its own until a save succeeds or the club changes.
  const sourceTouched = useRef(false);
  // The request id last sent: while the form still carries it, a retry must reach the server
  // unchanged (it is answered as the same entry), so the form never moves on its own.
  const sentEntryId = useRef<string | null>(null);
  // A save settled and the balances are being read again: what is on screen is from before it. A ref,
  // so the move effect of the very commit the save settles in already sees it; `rereads` counts the
  // finished re-reads so that effect runs again once the balances are current.
  const awaitingReread = useRef(false);
  const [rereads, setRereads] = useState(0);
  const previousClubId = useRef(selectedClubId);
  useEffect(() => {
    if (previousClubId.current === selectedClubId) return;
    previousClubId.current = selectedClubId;
    sourceTouched.current = false;
  }, [selectedClubId]);
  // Money moved with every save (and a refused one may mean it moved meanwhile): read it again once a save
  // settles. A successful entry save gives the form a new request id (SalaryManager): the user's pick no
  // longer holds, so the form may move to where the money is again.
  const reloadHoldings = sourceHoldings.reload;
  const previousSavingTarget = useRef<SavingTarget | null>(null);
  const entryId = entryForm.id;
  useEffect(() => {
    const before = previousSavingTarget.current;
    previousSavingTarget.current = savingTarget;
    if (dialog !== 'entry' || before === savingTarget) return;
    if (savingTarget === 'entry') sentEntryId.current = entryId;
    if (before !== null && savingTarget === null) {
      if (before === 'entry' && entryId !== sentEntryId.current) sourceTouched.current = false;
      awaitingReread.current = true;
      void reloadHoldings({ silent: true }).finally(() => {
        awaitingReread.current = false;
        setRereads((count) => count + 1);
      });
    }
  }, [dialog, entryId, reloadHoldings, savingTarget]);
  // Until the user picks the source or method, the form moves to where the money is: when the balances
  // are first read, and again after a new kind, employee or date, a successful save or a club switch.
  // Never while a save is on its way or its balances are re-read, and never a form whose request id was
  // already sent (a retry after a lost response must stay the same request).
  const autoSource = suggestion?.offered ? suggestion.source : null;
  const autoMethod = suggestion?.offered ? suggestion.method : null;
  useEffect(() => {
    if (autoSource === null || autoMethod === null) return;
    const busy = savingTarget !== null || awaitingReread.current;
    setEntryForm((form) => {
      const move = autoMoneySourceMove(
        { source: autoSource, method: autoMethod, offered: true },
        { touched: sourceTouched.current, busy, requestSent: form.id === sentEntryId.current },
      );
      return move ? withSalaryPaymentChoice(form, move, spendableMethods, () => crypto.randomUUID()) : form;
    });
  }, [autoMethod, autoSource, spendableMethods, rereads, savingTarget, setEntryForm]);
  // The most the amount may be (SAL-R39, SAL-R71, SAL-R76, `salaryPaymentCap`): a payment never goes above
  // the employee's balance nor what the chosen source and method hold; an advance or a loan only the source;
  // a debt repayment what is owed, and taken from salary the balance too. The balance is unknown (no cap from
  // it) until an employee is chosen and the page's figures are read.
  const entryFigures = salaryEmployeeFigures({ byEmployee: figures }, entrySelected?.id);
  const balanceKnown = dialog === 'entry' && entrySelected !== null && !loading && !loadError;
  const cap = dialog === 'entry'
    ? salaryPaymentCap({
      kind: entryForm.kind, repaidFrom: entryForm.repaid_from,
      maxPayment: balanceKnown ? entryFigures.maxPayment : null,
      loansOutstanding: balanceKnown ? entryFigures.loans.outstanding : null,
      sourceHeld: paysOut ? limit.available : null,
    })
    : { max: null, limitedBy: null };
  // Typing more takes the cap, and so does a new kind, source, method, date or reread that allows less.
  // What was typed is kept, so a cap that allows more (a source picked after typing, or the switch to an
  // advance) gets it back, up to its own figure.
  const amountCap = cap.max;
  const typedAmount = useRef(entryForm.amount);
  useEffect(() => {
    setEntryForm((form) => {
      // A cleared field (after a save, or a new kind or employee) forgets what was typed.
      if (form.amount === '') typedAmount.current = '';
      // While the figure is loading or unknown the field stays as it is.
      if (amountCap === null) return form;
      const capped = capSalaryPaymentAmount(typedAmount.current || form.amount, amountCap);
      return capped === form.amount ? form : { ...form, amount: capped };
    });
  }, [amountCap, setEntryForm]);
  function changeAmount(value: string) {
    typedAmount.current = value;
    setEntryForm({ ...entryForm, amount: capSalaryPaymentAmount(value, amountCap) });
  }
  const saving = savingTarget !== null;
  const selected = dialog === 'entry' ? entrySelected : selectedEmployee;
  const formDisabled = savingTarget === dialog || loading || loadError;
  const formError = dialog === 'entry' ? entryError : employeeError;
  const setupModeOptions = (['new', 'salary', 'kpi', 'profile'] as const).map((mode) => ({
    value: mode,
    label: t(mode === 'new' ? 'addEmployee' : mode === 'salary' ? 'changeSalary' : mode === 'kpi' ? 'changeKpi' : 'editEmployee'),
  }));
  const entryKindOptions = (['payment', 'advance', 'bonus', 'fine', 'absence', 'loan', 'loan_repayment'] as const).map((kind) => ({ value: kind, label: formKindLabel(kind) }));
  const title = dialog === 'entry'
    ? t('recordOperations')
    : t(setupMode === 'new' ? 'addEmployee' : setupMode === 'salary' ? 'changeSalary' : setupMode === 'kpi' ? 'changeKpi' : 'editEmployee');

  function renderEmployeeSelect() {
    return (
      <Field label={t('employee')} htmlFor={`salary-${dialog}-employee`} required className="sm:col-span-2">
        <Select
          id={`salary-${dialog}-employee`}
          required
          value={selected?.id ?? ''}
          onChange={(event) => {
            const employee = employees.find((e) => e.id === event.target.value) ?? null;
            if (dialog === 'entry') onOpenEntry(employee, entryForm.kind);
            else onSelectSetupEmployee(employee);
          }}
        >
          <option value="">{t('selectEmployee')}</option>
          {employees.filter((e) => dialog !== 'entry' || e.joined_on <= today).map((employee) => (
            <option key={employee.id} value={employee.id}>{employee.name} · {roleLabel(employee.job_title)}{employee.joined_on > today ? ` · ${t('upcoming')}` : ''}</option>
          ))}
        </Select>
      </Field>
    );
  }

  function renderEmployeeFields() {
    return (
      <>
        {(setupMode === 'new' || setupMode === 'profile') && (
          <>
            <Field label={t('name')} htmlFor="salary-employee-name" required>
              <Input id="salary-employee-name" required maxLength={120} value={employeeForm.name} onChange={(e) => setEmployeeForm({ ...employeeForm, name: e.target.value })} />
            </Field>
            <Field label={t('role')} htmlFor="salary-employee-role">
              <Select id="salary-employee-role" value={employeeForm.job_title} onChange={(e) => setEmployeeForm({ ...employeeForm, job_title: e.target.value })}>
                <option value="">{t('selectRole')}</option>
                {employeeRoles.map((option) => <option key={option} value={option}>{t(`roles.${option}`)}</option>)}
                {employeeForm.job_title && !knownEmployeeRole(employeeForm.job_title) && <option value={employeeForm.job_title}>{employeeForm.job_title}</option>}
              </Select>
            </Field>
          </>
        )}
        {(setupMode === 'new' || setupMode === 'profile') && (
          <Field label={t('effectiveDate')} hint={t(setupMode === 'new' ? 'futureHelp' : 'rateHelp')}>
            <DatePicker
              ariaLabel={t('effectiveDate')}
              min={selectedEmployee ? (selectedEmployee.joined_on > today ? selectedEmployee.joined_on : today) : '2000-01-01'}
              max={selectedEmployee ? (selectedEmployee.joined_on > today ? selectedEmployee.joined_on : today) : undefined}
              disabled={savingTarget === 'employee'}
              value={employeeForm.date}
              onChange={(date) => setEmployeeForm({ ...employeeForm, date })}
            />
          </Field>
        )}
        {(setupMode === 'salary' || setupMode === 'kpi') && (
          <p className="text-xs leading-5 text-gray-500 sm:col-span-2">{t('rateHelp')}</p>
        )}
        {setupMode !== 'kpi' && (
          <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
            <Field label={t('salaryType')} htmlFor="salary-type">
              <Select id="salary-type" value={employeeForm.salary_type} onChange={(e) => setEmployeeForm({ ...employeeForm, salary_type: e.target.value })}>
                <option value="daily">{t('daily')}</option>
                <option value="monthly">{t('monthly')}</option>
              </Select>
            </Field>
            <Field label={t('amount')} htmlFor="salary-amount" hint={t('zeroBaseHelp')}>
              <CurrencyInput id="salary-amount" value={employeeForm.amount} onValueChange={(value) => setEmployeeForm({ ...employeeForm, amount: value })} />
            </Field>
          </div>
        )}
        {setupMode !== 'salary' && (
          <>
          <Field label={t('kpiPercent')} htmlFor="salary-kpi">
            <DecimalInput id="salary-kpi" required value={employeeForm.kpi} onValueChange={(kpi) => setEmployeeForm({ ...employeeForm, kpi })} trailingAddon="%" />
          </Field>
            <Field label={t('kpiBasis')} htmlFor="salary-kpi-basis" hint={t(KPI_BASIS_LABELS[employeeForm.kpi_basis].help)} className="sm:col-span-2">
              <Select id="salary-kpi-basis" value={employeeForm.kpi_basis} onChange={(e) => setEmployeeForm({ ...employeeForm, ...kpiBasisChange(e.target.value as KpiBasis) })}>
                {KPI_BASES.map((basis) => <option key={basis} value={basis}>{t(KPI_BASIS_LABELS[basis].option)}</option>)}
              </Select>
            </Field>
            {employeeForm.kpi_basis !== 'game_club_income' && (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 sm:col-span-2" role="group" aria-label={t('kpiPools')}>
                <span className="text-sm font-medium text-gray-700">{t('kpiPools')}</span>
                <Checkbox label={t('poolGameClub')} checked={employeeForm.kpi_game_club} onChange={(e) => setEmployeeForm({ ...employeeForm, kpi_game_club: e.target.checked })} />
                <Checkbox label={t('poolBar')} checked={employeeForm.kpi_bar} onChange={(e) => setEmployeeForm({ ...employeeForm, kpi_bar: e.target.checked })} />
              </div>
            )}
          </>
        )}
        {(setupMode === 'new' || setupMode === 'profile') && (
          <Checkbox className="self-end" label={t('active')} checked={employeeForm.active} onChange={(e) => setEmployeeForm({ ...employeeForm, active: e.target.checked })} />
        )}
      </>
    );
  }

  /** A new source keeps the chosen method when it offers it, else starts on its first one. */
  function changeSource(source: SalaryPaymentSource) {
    sourceTouched.current = true;
    setEntryForm(withSalaryPaymentSource(entryForm, source, spendableMethods, () => crypto.randomUUID()));
  }

  function changeMethod(method: EntryPaymentMethod) {
    sourceTouched.current = true;
    setEntryForm({ ...entryForm, payment_method: method });
  }

  /** The balance line's switch: the same amount as an advance, which may go above the balance (SAL-R39). */
  function switchToAdvance() {
    // A new kind gets a new request id (SalaryManager `openEntry`); what was typed comes back, up to
    // what the source holds, since an advance is capped by the source alone.
    onOpenEntry(entrySelected, 'advance');
    const typed = typedAmount.current;
    if (!typed) return;
    const advanceCap = salaryPaymentCap({ kind: 'advance', maxPayment: null, loansOutstanding: null, sourceHeld: limit.available }).max;
    setEntryForm((form) => ({ ...form, amount: capSalaryPaymentAmount(typed, advanceCap) }));
  }

  /** The alert's switch: the user's own choice from then on. */
  function switchToSuggestion() {
    if (!suggestion?.offered) return;
    sourceTouched.current = true;
    setEntryForm(withSalaryPaymentChoice(entryForm, suggestion, spendableMethods, () => crypto.randomUUID()));
  }

  function sourceHint(source: SalaryPaymentSource) {
    if (source === 'reserve') return t('paidFromReserveHint');
    if (source === 'collected') return tp('collectedHint');
    if (source === 'collected_bar') return tp('collectedBarHint');
    return undefined;
  }

  /** What the figures under the methods are: the till's, collected money's, or the bar till's. */
  function methodHint(source: SalaryPaymentSource) {
    if (!paymentMethods.some((method) => heldIn(method) !== null)) return undefined;
    if (source === 'game_club') return t('tillBalancesHint');
    if (source === 'bar') return tp('barTillHint');
    return tp('collectedBalancesHelp');
  }

  /** Says why Terminal is missing, where the source would offer it to the owner. */
  function terminalHint(source: SalaryPaymentSource) {
    return source !== 'collected_bar' && spendableMethods.length < enabledPaymentMethods.length ? tc('terminalOwnerOnly') : undefined;
  }

  /** A method's name, with what the chosen source holds in it when that is known. */
  function methodOptionLabel(method: EntryPaymentMethod) {
    const name = tc(`paymentMethods.${method}`);
    const held = heldIn(method);
    return held === null ? name : `${name} · ${currency(held)}`;
  }

  /** Blocked like the expense form: the database would refuse it, so it is not sent. */
  function submit(event: FormEvent) {
    if (dialog === 'entry' && paysOut && limit.over) {
      event.preventDefault();
      return;
    }
    onSubmit(event, dialog);
  }

  function renderEntryFields() {
    const own = entryFigures;
    // Under one sum either way reads as settled (0), as on the employee's card.
    const balance = own.balance;
    // An advance shows where the balance lands once it is recorded (usually an advance, shown unsigned).
    // Under one sum either way it lands settled.
    const typedAmount = parseCurrencyInput(entryForm.amount);
    const after = entryForm.kind === 'advance' && selected && Number.isFinite(typedAmount) && typedAmount > 0
      ? settledSalaryBalance(salaryBalanceAfterPayment(own.months, typedAmount))
      : null;
    const loanKind = entryForm.kind === 'loan' || entryForm.kind === 'loan_repayment';
    // Under the balance, this business month's part of it, from the card's own figures (SAL-R82): what the
    // month left (earned − paid, a minus and "Advance" when more was paid), its earned and paid, and what
    // earlier months carried in when not 0, so the lines add up to the balance as on the card.
    const monthLabel = formatYearMonth(month, locale);
    const { left: monthLeft, carriedIn: carried, earnings: monthEarnings } = own.month;
    const monthDetail = balanceKnown ? (
      <>
        <span className="block font-medium text-gray-900">
          {t(monthLeft < 0 ? 'monthLeftAdvance' : 'monthLeft', { month: monthLabel })}: <span className="whitespace-nowrap tabular-nums">{currency(monthLeft)}</span>
        </span>
        <span className="block tabular-nums text-gray-500">
          <span className="whitespace-nowrap">{t('monthLeftEarned', { amount: formatCurrency(monthEarnings.earned) })}</span>
          {' · '}
          <span className="whitespace-nowrap">{t('monthLeftPaid', { amount: formatCurrency(monthEarnings.paid) })}</span>
        </span>
        {carried !== 0 && (
          <span className="block text-gray-500">
            {t('breakdownCarried')}: <span className="whitespace-nowrap tabular-nums">{formatCurrency(carried)}</span>
          </span>
        )}
      </>
    ) : undefined;
    return (
      <>
        {/* A negative balance is an advance, named and shown without a sign as on the employee's card. A loan form shows what is still owed on loans instead. */}
        {loanKind
          ? <StatTile className="sm:col-span-2" variant="soft" label={t('loanOutstanding')} value={formatCurrency(own.loans.outstanding)} unit={tc('currency')} tone="warning" />
          : <StatTile className="sm:col-span-2" variant="soft" label={t(balance < 0 ? 'advance' : 'balance')} value={formatCurrency(Math.abs(balance))} unit={tc('currency')} tone="primary" detail={monthDetail} />}
        {entryForm.kind !== 'absence' && (
          <Field
            label={t('amount')}
            htmlFor="salary-entry-amount"
            required
            labelAddon={paysOut && limit.available !== null ? (
              <span className={cn('ml-auto text-xs font-normal tabular-nums', limit.over || limit.available <= 0 ? 'font-semibold text-danger-600' : 'text-gray-500')}>
                {tp('availableAmount', { amount: currency(limit.available) })}
              </span>
            ) : undefined}
            // The amount is capped at what the source holds (SAL-R76); this shows only before the cap applies.
            error={paysOut && limit.over && limit.available !== null
              ? entryForm.payment_source === 'bar' ? tp(barTillShortKey(canPayFromCollected)) : tp('overBalance', { amount: currency(limit.available) })
              : undefined}
            hint={after === null ? undefined : t('balanceAfter', { label: t(after < 0 ? 'advanceKind' : 'balance'), amount: currency(Math.abs(after)) })}
          >
            <CurrencyInput id="salary-entry-amount" required value={entryForm.amount} onValueChange={changeAmount} />
          </Field>
        )}
        <Field label={t('date')} className={entryForm.kind === 'absence' ? 'sm:col-span-2' : undefined} error={monthClosed ? tc('monthClosed') : undefined}>
          <DatePicker ariaLabel={t('date')} min={entryForm.kind === 'loan_repayment' && own.loans.since > (selected?.joined_on ?? '') ? own.loans.since : selected?.joined_on} max={today} disabled={savingTarget === 'entry'} value={entryForm.date} onChange={(date) => setEntryForm({ ...entryForm, date })} />
        </Field>
        {/* A payment stops at the balance (SAL-R39): said once the amount reaches it, or when nothing is owed. */}
        {entryForm.kind === 'payment' && cap.limitedBy === 'balance' && cap.max !== null && (cap.max === 0 || typedAmount >= cap.max) && (
          <InlineAlert
            className="sm:col-span-2"
            variant="info"
            size="sm"
            action={<Button type="button" size="sm" variant="outline" onClick={switchToAdvance}>{t('paymentBalanceCapSwitch')}</Button>}
          >
            {t('paymentBalanceCap', { amount: currency(cap.max) })}
          </InlineAlert>
        )}
        {/* Under the amount and date: the chosen source and method hold nothing, so say where the money is (SAL-R79). */}
        {paysOut && suggestion && (
          <InlineAlert
            className="sm:col-span-2"
            variant="info"
            size="sm"
            action={suggestion.offered ? (
              <Button type="button" size="sm" variant="outline" onClick={switchToSuggestion}>{tp('heldElsewhereSwitch')}</Button>
            ) : undefined}
          >
            {suggestion.offered
              ? tp('heldElsewhere', { source: tp(`paymentSources.${suggestion.source}`), method: tc(`paymentMethods.${suggestion.method}`), amount: currency(suggestion.held) })
              : tp('heldCollectedNoAccess')}
          </InlineAlert>
        )}
        {/* A loan leaves the money like a payment; it is not salary. */}
        {paysOut && (
          <>
            {sourceHoldings.error && (
              <LoadErrorAlert className="sm:col-span-2" retrying={sourceHoldings.loading} onRetry={() => void sourceHoldings.reload()}>
                {tp('balancesLoadError')}
              </LoadErrorAlert>
            )}
            <Field
              label={tp('paymentSource')}
              htmlFor="salary-entry-source"
              // The reserve has no methods: its field takes the whole row.
              className={entryForm.payment_source === 'reserve' ? 'sm:col-span-2' : undefined}
              hint={sourceHint(entryForm.payment_source)}
            >
              <Select id="salary-entry-source" value={entryForm.payment_source} onChange={(e) => changeSource(e.target.value as SalaryPaymentSource)}>
                {paymentSources.map((source) => <option key={source} value={source}>{tp(`paymentSources.${source}`)}</option>)}
              </Select>
            </Field>
            {paymentMethods.length > 0 && (
              <Field label={tp('paymentMethod')} htmlFor="salary-entry-method" hint={[methodHint(entryForm.payment_source), terminalHint(entryForm.payment_source)].filter(Boolean).join(' ') || undefined}>
                <Select id="salary-entry-method" value={entryForm.payment_method} onChange={(e) => changeMethod(e.target.value as EntryPaymentMethod)}>
                  {paymentMethods.map((method) => <option key={method} value={method}>{methodOptionLabel(method)}</option>)}
                </Select>
              </Field>
            )}
          </>
        )}
        {entryForm.kind === 'loan_repayment' && (
          <Field
            label={t('loanRepaidHow')}
            htmlFor="salary-entry-repaid-from"
            className="sm:col-span-2"
            hint={entryForm.repaid_from === 'salary' ? t('loanRepaidSalaryHint', { amount: currency(Math.max(0, balance)) }) : t('loanRepaidOwnerHint')}
          >
            <Select id="salary-entry-repaid-from" value={entryForm.repaid_from} onChange={(e) => setEntryForm({ ...entryForm, repaid_from: e.target.value === 'owner' ? 'owner' : 'salary' })}>
              <option value="salary">{t('loanRepaidFrom.salary')}</option>
              <option value="owner">{t('loanRepaidFrom.owner')}</option>
            </Select>
          </Field>
        )}
        <Field label={t('comment')} htmlFor="salary-entry-comment" className="sm:col-span-2">
          <Textarea id="salary-entry-comment" maxLength={1000} value={entryForm.comment} onChange={(e) => setEntryForm({ ...entryForm, comment: e.target.value })} />
        </Field>
      </>
    );
  }

  // Nobody to pay yet: say so instead of an empty employee list.
  if (dialog === 'entry' && employees.length === 0 && !loading && !loadError) {
    return (
      <Card as="section" id="salary-entry-form" padding="lg">
        <SectionHeading title={title} />
        <EmptyState compact title={t('emptyTitle')} description={t('emptyDescription')} />
      </Card>
    );
  }

  return (
    <Card as="section" id={dialog === 'entry' ? 'salary-entry-form' : 'salary-employee-form'} padding="lg">
      <SectionHeading title={title} className="mb-5" />
      {dialog === 'employee' && (
        <SegmentedControl
          variant="soft"
          // Four labels never fit on one row inside the half-width form card.
          className="mb-5 grid-cols-2"
          columns="auto"
          label={t('salarySetup')}
          options={setupModeOptions}
          value={setupMode}
          disabled={formDisabled}
          onChange={onSetupModeChange}
        />
      )}
      <form onSubmit={submit} className="space-y-4">
        <fieldset disabled={formDisabled} className="grid gap-4 sm:grid-cols-2">
          {dialog === 'entry' && (
            <div className="sm:col-span-2">
              <SegmentedControl
                variant="soft"
                // Seven kinds do not fit one row: two to a row on a phone, four on wider screens.
                className="grid-cols-2 sm:grid-cols-4"
                columns="auto"
                label={t('entryType')}
                options={entryKindOptions}
                value={entryForm.kind}
                onChange={(kind) => onOpenEntry(selected, kind)}
              />
              <p className="mt-2 text-xs leading-5 text-gray-500">{t(`${entryForm.kind}Hint`)}</p>
            </div>
          )}
          {(dialog === 'entry' || setupMode !== 'new') && renderEmployeeSelect()}
          {dialog === 'employee' ? renderEmployeeFields() : renderEntryFields()}
        </fieldset>
        {formError && <InlineAlert variant="danger">{formError}</InlineAlert>}
        <Button
          type="submit"
          fullWidth
          loading={savingTarget === dialog}
          loadingLabel={tc('saving')}
          disabled={loading || loadError || (saving && savingTarget !== dialog) || ((dialog === 'entry' || setupMode !== 'new') && !selected) || (dialog === 'entry' && (monthClosed || (paysOut && limit.over)))}
        >
          {dialog === 'entry' ? t(`record_${entryForm.kind}`) : tc('save')}
        </Button>
      </form>
    </Card>
  );
}
