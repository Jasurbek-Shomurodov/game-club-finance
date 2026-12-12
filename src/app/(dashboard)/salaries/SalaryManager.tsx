'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Banknote, Building2, CalendarCheck, Gift, HandCoins, ShieldAlert, Users, Wallet } from 'lucide-react';
import { useClub } from '@/components/layout/DashboardShell';
import { SectionTabs } from '@/components/layout/SectionTabs';
import {
  Badge,
  Card,
  ConfirmDialog,
  DatePicker,
  Disclosure,
  EmptyState,
  Field,
  InlineAlert,
  LoadErrorAlert,
  MetricCard,
  MetricMoney,
  PageHeader,
  SkeletonStatus,
  Textarea,
  useToast,
} from '@/components/PresentationFoundation';
import { SalariesSkeleton, salaryHistoryMetricGridClassName, salaryMetricGridClassName } from './SalariesSkeleton';
import { scrollBehavior } from '@/lib/scroll';
import { loadSalaries, loadSalaryEntries } from '@/lib/supabase/salaries';
import {
  applySalaryPaymentChanges,
  calculateSalaries,
  combineSalaryMonths,
  deactivatedFrom,
  deactivationCancelsRates,
  displayedRate,
  earliestActivationDate,
  earliestDeactivationDate,
  employeeLoans,
  employeeStatus,
  maxSalaryPayment,
  rateInForce,
  salaryAdvancesPaid,
  salaryEarnings,
  salaryOwed,
  salaryPaymentsBySource,
  scheduledDeactivation,
  shownSalaryBalance,
  type KpiBasis,
  type SalaryEmployee,
} from '@/lib/calculations/salaries';
import { outstandingDebtSplit } from '@/lib/calculations/shortageCharges';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { formatCurrency, formatCurrencyInput, formatDateOnly, formatDecimalInput, parseCurrencyInput, parseDecimalInput } from '@/lib/formatters';
import { defaultPaymentMethod } from '@/lib/paymentMethods';
import { salaryPaymentRequest } from '@/lib/salaryPaidFrom';
import { canAccessFeature } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useBusinessRollover } from '@/lib/useBusinessPeriod';
import { useClubQuery } from '@/lib/useClubQuery';
import { mergeUntouchedFields } from '@/lib/formMerge';
import { EmployeeEditDialog, employeeEditChanges, employeeEditState, withLandedEmployeeChange, type EmployeeEditState } from './EmployeeEditDialog';
import { EmployeesView } from './EmployeesView';
import { PayrollGlance, PayrollGlanceSkeleton } from './PayrollGlance';
import { HistoryView } from './HistoryView';
import { OperationsForms, type EmployeeFormState, type EntryFormState, type FormDialog } from './OperationsForms';
import {
  knownEmployeeRole,
  postSalary,
  useSalaryText,
  type DeletionTarget,
  type EmployeeRateSummary,
  type EntryKind,
  type HistoryKindFilter,
  type SalaryView,
  type SavingTarget,
  type SetupMode,
} from './shared';

const emptyData: Awaited<ReturnType<typeof loadSalaries>> = { employees: [], rates: [], entries: [], deleterNames: {}, monthlyProfit: [], dailyIncome: [], dailyBarIncome: [] };

const VIEW_PATHS: Record<SalaryView, string> = { employees: '/salaries/employees', operations: '/salaries/operations', history: '/salaries/history' };
const SALARY_VIEWS = Object.keys(VIEW_PATHS) as SalaryView[];

export default function SalariesPage({ view = 'employees', employeeId }: { view?: SalaryView; employeeId?: string }) {
  const t = useTranslations('salaries');
  const { selectedClubId, loading: clubLoading } = useClub();
  if (!selectedClubId) {
    if (clubLoading) return <SkeletonStatus><SalariesSkeleton view={view} /></SkeletonStatus>;
    return <Card><EmptyState icon={Building2} title={t('noClubTitle')} description={t('noClubDescription')} /></Card>;
  }
  // Each /salaries route is its own page, so switching views remounts anyway;
  // the key additionally resets all local state when the club changes.
  return <SalaryManager key={`${selectedClubId}:${view}:${employeeId ?? ''}`} clubId={selectedClubId} view={view} employeeId={employeeId} />;
}

function SalaryManager({ clubId, view: initialView, employeeId }: { clubId: string; view: SalaryView; employeeId?: string }) {
  const t = useTranslations('salaries');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  // The route decides the initial view; the segmented control switches views
  // in place so the loaded data is reused instead of refetched.
  const [view, setView] = useState<SalaryView>(initialView);
  const { businessDayStartHour, enabledPaymentMethods, role, featureAccess } = useClub();
  const { showToast, toastElement } = useToast();
  const { writeErrorMessage } = useSalaryText();
  // Salary editors record payments, bonuses and fines; only owners change employees, salary, KPI or activation, or delete records.
  const canEdit = canAccessFeature(role, featureAccess, 'salaries');
  const isOwner = role === 'owner';
  const today = useBusinessToday(businessDayStartHour);
  const [deletion, setDeletion] = useState<DeletionTarget | null>(null);
  // A headline card on the history tab narrows the transactions to its kind; tapping it again clears it.
  const [historyKind, setHistoryKind] = useState<HistoryKindFilter | null>(null);
  const showTransactions = (kind: HistoryKindFilter | null) => {
    setHistoryKind((current) => (kind !== null && current === kind ? null : kind));
    document.getElementById('salary-transactions')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  };
  const [employeeEdit, setEmployeeEdit] = useState<EmployeeEditState | null>(null);
  const [deactivation, setDeactivation] = useState<{ employee: SalaryEmployee; date: string; earliest: string } | null>(null);
  const [deactivationError, setDeactivationError] = useState('');
  const [activation, setActivation] = useState<{ employee: SalaryEmployee; date: string; earliest: string } | null>(null);
  const [activationError, setActivationError] = useState('');
  const [editError, setEditError] = useState('');
  const [savingTarget, setSavingTarget] = useState<SavingTarget | null>(null);
  const saving = savingTarget !== null;
  const [entryError, setEntryError] = useState('');
  const [employeeError, setEmployeeError] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [setupMode, setSetupMode] = useState<SetupMode>('new');
  const [entrySelected, setEntrySelected] = useState<SalaryEmployee | null>(null);
  const [selectedEmployee, setSelected] = useState<SalaryEmployee | null>(null);
  const [employeeForm, setEmployeeForm] = useState<EmployeeFormState>(() => ({ id: crypto.randomUUID(), name: '', job_title: '', date: today, salary_type: 'daily', amount: '0', kpi: '0', kpi_basis: 'overall_profit', kpi_game_club: true, kpi_bar: true, active: true }));
  const [entryForm, setEntryForm] = useState<EntryFormState>(() => ({ id: crypto.randomUUID(), kind: 'payment', amount: '', date: today, comment: '', payment_method: defaultPaymentMethod(enabledPaymentMethods), payment_source: 'game_club', repaid_from: 'salary' }));
  const mutating = useRef(false);
  // Unsaved "new employee" draft, kept while the user looks at another setup mode.
  const newEmployeeDraft = useRef<EmployeeFormState | null>(null);
  // What the setup form was last filled with for the selected employee.
  const employeeFormBaseline = useRef<EmployeeFormState | null>(null);
  // Shared by full loads and the entries-only reload so only the latest lands.
  const generation = useRef(0);
  // The loader reads the day through a ref so a rollover does not make it a
  // new loader (which would show the skeleton and disable the forms).
  const todayRef = useRef(today);
  useEffect(() => { todayRef.current = today; }, [today]);
  const loadAll = useCallback(() => {
    generation.current += 1;
    return loadSalaries(clubId, todayRef.current);
  }, [clubId]);
  const salaries = useClubQuery(loadAll, emptyData);
  const { data, setData, loading, reload } = salaries;
  const loadError = salaries.error;
  // When the business day rolls over, dates still on the old day follow it;
  // edited dates are kept. Balances are re-read for the new day in place.
  useBusinessRollover(today, (previousDay, nextDay) => {
    setEntryForm((form) => (form.date === previousDay ? { ...form, date: nextDay } : form));
    setEmployeeForm((form) => (form.date === previousDay ? { ...form, date: nextDay } : form));
    void reload({ silent: true });
  });
  const balances = useMemo(() => calculateSalaries({ ...data, throughDate: today }), [data, today]);
  // One pass per employee instead of re-filtering every rate on each lookup.
  const summaries = useMemo(() => new Map<string, EmployeeRateSummary>(data.employees.map((employee) => {
    const display = displayedRate(data.rates, employee.id, today);
    return [employee.id, { current: rateInForce(data.rates, employee.id, today), display, status: employeeStatus(employee, display, today), deactivatesOn: scheduledDeactivation(data.rates, employee.id, today), deactivatedFrom: deactivatedFrom(data.rates, employee.id, today) }];
  })), [data.employees, data.rates, today]);
  // Hidden employees stay in `data` for the KPI calculation above, which their
  // fixed pay is part of, but leave every list, total and history.
  const employees = useMemo(() => data.employees.filter((e) => !e.deleted_at), [data.employees]);
  const shownRates = useMemo(() => { const ids = new Set(employees.map((e) => e.id)); return data.rates.filter((r) => ids.has(r.employee_id)); }, [data.rates, employees]);
  const shownEntries = useMemo(() => { const ids = new Set(employees.map((e) => e.id)); return data.entries.filter((e) => ids.has(e.employee_id)); }, [data.entries, employees]);
  const historyEmployee = employees.find((employee) => employee.id === employeeId);
  const upcomingCount = employees.filter((e) => summaries.get(e.id)?.status === 'upcoming').length;
  const activeCount = employees.filter((e) => summaries.get(e.id)?.current?.active).length;
  const activeIds = useMemo(() => new Set(employees.filter((e) => summaries.get(e.id)?.display?.active).map((e) => e.id)), [employees, summaries]);
  // Deactivated staff keep their balance on their card but stay out of the club's total due.
  const due = employees
    .filter((e) => summaries.get(e.id)?.display?.active)
    // Under one sum owed reads as settled and adds nothing.
    .reduce((sum, e) => sum + salaryOwed(balances[e.id] ?? []), 0);
  // Without an employee in the route, history covers the whole club.
  const historyMonths = useMemo(() => (employeeId
    ? balances[employeeId] ?? []
    : combineSalaryMonths(Object.fromEntries(employees.map((e) => [e.id, balances[e.id] ?? []])))), [balances, employeeId, employees]);
  // Employee cards show the current business month, so their payment split is this month's too.
  const paidBySource = useMemo(() => salaryPaymentsBySource(data.entries.filter((entry) => entry.date >= `${today.slice(0, 7)}-01`), today), [data.entries, today]);
  // The part of this month's payments made as advances, shown under Paid in the balance modal.
  const advancesPaid = useMemo(() => salaryAdvancesPaid(data.entries, `${today.slice(0, 7)}-01`, today), [data.entries, today]);
  // What each employee still owes on loans (209) and bar shortages charged to them (215), through today.
  const loans = useMemo(() => employeeLoans(data.entries, today), [data.entries, today]);
  // The same debt split into loans and shortages, repayments taking the oldest first.
  const debtSplit = useMemo(() => outstandingDebtSplit(data.entries, today), [data.entries, today]);
  // The part of this month's Paid that was taken from salary to repay a loan: no cash left a till for it.
  const loanRepaidFromSalary = useMemo(() => Object.fromEntries(Object.entries(employeeLoans(data.entries.filter((entry) => entry.date >= `${today.slice(0, 7)}-01`), today))
    .map(([id, totals]) => [id, totals.repaidFromSalary])), [data.entries, today]);
  // This business month's salary cost across the club, history view aside.
  const thisMonth = historyMonths.find((month) => month.month === today.slice(0, 7));

  // An entry changes only entries and, for payments, the linked salary expense;
  // that expense's effect on earned profit is applied locally instead of
  // reloading employees, rates and the whole profit snapshot. It merges into
  // the query's data, so it stays outside useClubQuery and shares `generation`
  // with full loads: a newer full load discards it. The write already
  // succeeded, so a failed refresh falls back to a silent full reload rather
  // than a page-level load error that would disable the forms.
  const reloadEntries = useCallback(async () => {
    const request = ++generation.current;
    try {
      const { entries, deleterNames } = await loadSalaryEntries(clubId, today);
      if (request === generation.current) {
        setData((previous) => ({ ...previous, entries, deleterNames: { ...previous.deleterNames, ...deleterNames }, monthlyProfit: applySalaryPaymentChanges(previous.monthlyProfit, previous.entries, entries) }));
      }
    } catch {
      if (request === generation.current) await reload({ silent: true });
    }
  }, [clubId, reload, setData, today]);

  const employeeFormFor = useCallback((employee: SalaryEmployee | null): EmployeeFormState => {
    const rate = employee ? summaries.get(employee.id)?.display : undefined;
    return {
      id: employee?.id ?? crypto.randomUUID(),
      name: employee?.name ?? '',
      job_title: knownEmployeeRole(employee?.job_title ?? '') ?? employee?.job_title ?? '',
      date: employee && employee.joined_on > today ? employee.joined_on : today,
      salary_type: rate?.salary_type ?? 'daily',
      amount: rate ? formatCurrencyInput(Number(rate.amount)) : '0',
      kpi: formatDecimalInput(Number(rate?.kpi_percent ?? 0)),
      kpi_basis: (rate?.kpi_basis ?? 'overall_profit') as KpiBasis,
      kpi_game_club: rate?.kpi_game_club ?? true,
      kpi_bar: rate?.kpi_bar ?? true,
      active: rate?.active ?? true,
    };
  }, [summaries, today]);

  // The setup form outlives the tabs: a change made elsewhere (deactivating on
  // Employees, a pencil edit, a deleted rate) must reach it, or its next save
  // would write the old values back. Fields being typed in are kept.
  useEffect(() => {
    const employee = selectedEmployee && data.employees.find((row) => row.id === selectedEmployee.id);
    if (!employee) return;
    const fresh = employeeFormFor(employee);
    const baseline = employeeFormBaseline.current ?? fresh;
    employeeFormBaseline.current = fresh;
    setEmployeeForm((form) => (form.id === fresh.id ? mergeUntouchedFields(form, baseline, fresh) : form));
  }, [data.employees, employeeFormFor, selectedEmployee]);

  // Forms are rendered inline, so selecting an employee or switching a
  // segmented option never scrolls the page.
  function selectSetupEmployee(employee: SalaryEmployee | null) {
    if (savingTarget === 'employee' || !isOwner) return;
    const fresh = employeeFormFor(employee);
    employeeFormBaseline.current = fresh;
    setSelected(employee);
    setEmployeeForm(fresh);
    setEmployeeError('');
  }

  function changeSetupMode(mode: SetupMode) {
    if (savingTarget === 'employee' || !isOwner || mode === setupMode) return;
    setEmployeeError('');
    if (setupMode === 'new') newEmployeeDraft.current = employeeForm;
    if (mode === 'new') {
      // A new employee always gets a fresh id so it can never overwrite the selected one.
      setSelected(null);
      setEmployeeForm(newEmployeeDraft.current ?? employeeFormFor(null));
    } else if (setupMode === 'new') {
      setEmployeeForm(employeeFormFor(selectedEmployee));
    }
    setSetupMode(mode);
  }

  function openEntry(employee: SalaryEmployee | null, kind: EntryKind = 'payment') {
    if (savingTarget === 'entry' || !canEdit) return;
    setEntrySelected(employee);
    // Keep the typed amount and comment; only a new request id and kind change.
    setEntryForm((current) => (current.kind === kind && employee?.id === entrySelected?.id
      ? current
      : { ...current, id: crypto.randomUUID(), kind, date: employee?.id === entrySelected?.id ? current.date : today }));
    setEntryError('');
  }

  async function save(event: FormEvent, dialog: FormDialog) {
    const setError = dialog === 'entry' ? setEntryError : setEmployeeError;
    const targetEmployee = dialog === 'entry' ? entrySelected : selectedEmployee;
    event.preventDefault();
    const allowed = dialog === 'entry' ? canEdit : isOwner;
    if (!allowed || mutating.current) return;
    if ((dialog === 'entry' || setupMode !== 'new') && !targetEmployee) return;
    // A "did not come" day carries no amount.
    const absence = dialog === 'entry' && entryForm.kind === 'absence';
    const amount = absence ? 0 : dialog === 'employee' && setupMode === 'kpi' ? parseDecimalInput(employeeForm.kpi) : parseCurrencyInput(dialog === 'employee' ? employeeForm.amount : entryForm.amount);
    if (!absence && (!Number.isFinite(amount) || amount >= 100000000000000 || (dialog === 'employee' ? amount < 0 : amount <= 0))) {
      setError(tc('invalidAmount'));
      return;
    }
    // Only a plain payment is capped at the balance; an advance is paid before it is earned.
    // The cap is the balance in whole sums, as shown, so the exact shown balance can be paid.
    if (dialog === 'entry' && entryForm.kind === 'payment') {
      const max = maxSalaryPayment(balances[targetEmployee!.id] ?? []);
      if (amount > max) {
        setError(t('paymentExceedsBalance', { max: formatCurrency(max), currency: tc('currency') }));
        return;
      }
    }
    if (dialog === 'entry' && entryForm.kind === 'loan_repayment' && entryForm.date < (loans[targetEmployee!.id]?.since ?? '')) {
      setError(t('loanRepaymentBeforeLoan'));
      return;
    }
    // A repayment is capped at what the employee owes (loans and bar shortages); taken from salary, also at the salary owed.
    if (dialog === 'entry' && entryForm.kind === 'loan_repayment') {
      const outstanding = loans[targetEmployee!.id]?.outstanding ?? 0;
      if (amount > outstanding) {
        setError(t('loanRepaymentExceeds', { max: formatCurrency(outstanding), currency: tc('currency') }));
        return;
      }
      const max = maxSalaryPayment(balances[targetEmployee!.id] ?? []);
      if (entryForm.repaid_from === 'salary' && amount > max) {
        setError(t('loanRepaymentExceedsSalary', { max: formatCurrency(max), currency: tc('currency') }));
        return;
      }
    }
    // The KPI field is free text ("12,5"), so its 0-100 range is checked here, not by the browser.
    if (dialog === 'employee' && setupMode !== 'salary' && parseDecimalInput(employeeForm.kpi) > 100) {
      setError(tc('invalidAmount'));
      return;
    }
    if (dialog === 'employee' && setupMode !== 'salary' && !employeeForm.kpi_game_club && !employeeForm.kpi_bar) {
      setError(t('kpiPoolRequired'));
      return;
    }
    mutating.current = true;
    setSavingTarget(dialog);
    setError('');
    try {
      if (dialog === 'entry') {
        const paysOut = entryForm.kind === 'payment' || entryForm.kind === 'advance' || entryForm.kind === 'loan';
        // The till, collected money or the reserve (212): the side the row lives on, its method, and where it was paid from.
        const paidWith = paysOut ? salaryPaymentRequest(entryForm.payment_source, entryForm.payment_method) : null;
        await postSalary(clubId, {
          action: 'record_entry', employeeId: targetEmployee!.id, requestId: entryForm.id, date: entryForm.date,
          kind: entryForm.kind, amount, comment: entryForm.comment.trim(),
          paymentMethod: paidWith?.paymentMethod ?? null,
          paymentSource: paidWith?.paymentSource ?? null,
          ...(paidWith?.paidFrom ? { paidFrom: paidWith.paidFrom } : {}),
          ...(entryForm.kind === 'loan_repayment' ? { repaidFrom: entryForm.repaid_from } : {}),
        });
      } else if (setupMode === 'salary' || setupMode === 'kpi') {
        await postSalary(clubId, {
          action: 'change_term', employeeId: targetEmployee!.id, kind: setupMode, amount, salaryType: employeeForm.salary_type,
          ...(setupMode === 'kpi' ? { kpiBasis: employeeForm.kpi_basis, kpiGameClub: employeeForm.kpi_game_club, kpiBar: employeeForm.kpi_bar } : {}),
        });
      } else {
        await postSalary(clubId, {
          action: 'save_employee', employeeId: employeeForm.id, name: employeeForm.name.trim(), jobTitle: employeeForm.job_title.trim(),
          date: employeeForm.date, salaryType: employeeForm.salary_type, amount, kpi: parseDecimalInput(employeeForm.kpi), active: employeeForm.active,
          kpiBasis: employeeForm.kpi_basis, kpiGameClub: employeeForm.kpi_game_club, kpiBar: employeeForm.kpi_bar,
        });
      }
      if (dialog === 'entry') setEntryForm((form) => ({ ...form, id: crypto.randomUUID(), amount: '', comment: '' }));
      else if (setupMode === 'new') {
        newEmployeeDraft.current = null;
        setEmployeeForm((form) => ({ ...form, id: crypto.randomUUID(), name: '', job_title: '', amount: '0', kpi: '0' }));
      }
      showToast(t('saved'));
      await (dialog === 'entry' ? reloadEntries() : reload({ silent: true }));
    } catch (error) { setError(writeErrorMessage(error)); }
    finally { mutating.current = false; setSavingTarget(null); }
  }

  function openEmployeeEdit(employee: SalaryEmployee) {
    if (!isOwner || saving) return;
    setEditError('');
    setEmployeeEdit(employeeEditState(employee, summaries.get(employee.id)?.display, { rates: data.rates, today }));
  }

  // Role, salary and KPI are separate owner actions (each logged and announced
  // on its own); only the parts that changed are sent, one after another, so a
  // KPI change applies on top of a salary change saved a moment earlier.
  async function saveEmployeeEdit() {
    if (!employeeEdit || !isOwner || mutating.current) return;
    const changes = employeeEditChanges(employeeEdit);
    const amount = parseCurrencyInput(employeeEdit.amount);
    const kpi = parseDecimalInput(employeeEdit.kpi);
    if (changes.salary && (!Number.isFinite(amount) || amount < 0 || amount >= 100000000000000)) { setEditError(tc('invalidAmount')); return; }
    if (changes.kpi && (!Number.isFinite(kpi) || kpi < 0 || kpi > 100)) { setEditError(tc('invalidAmount')); return; }
    if (changes.kpi && !employeeEdit.kpi_game_club && !employeeEdit.kpi_bar) { setEditError(t('kpiPoolRequired')); return; }
    const employeeId = employeeEdit.employee.id;
    // Only a backdated change sends its date; today's keeps working on databases before migration 123.
    const from = employeeEdit.date !== employeeEdit.defaultDate ? { date: employeeEdit.date } : {};
    mutating.current = true;
    setSavingTarget('employee');
    setEditError('');
    let wrote = false;
    // Each landed part joins the baseline, so a retry after a failure sends only what is left.
    let landed = employeeEdit;
    const markLanded = (part: 'role' | 'salary' | 'kpi') => {
      landed = withLandedEmployeeChange(landed, part);
      setEmployeeEdit(landed);
      wrote = true;
    };
    try {
      if (changes.role) {
        await postSalary(clubId, { action: 'change_role', employeeId, jobTitle: employeeEdit.role.trim() });
        markLanded('role');
      }
      if (changes.salary) {
        await postSalary(clubId, { action: 'change_term', employeeId, kind: 'salary', amount, salaryType: employeeEdit.salary_type, ...from });
        markLanded('salary');
      }
      if (changes.kpi) {
        await postSalary(clubId, {
          action: 'change_term', employeeId, kind: 'kpi', amount: kpi,
          kpiBasis: employeeEdit.kpi_basis, kpiGameClub: employeeEdit.kpi_game_club, kpiBar: employeeEdit.kpi_bar, ...from,
        });
        markLanded('kpi');
      }
      setEmployeeEdit(null);
      showToast(t('saved'));
    } catch (error) { setEditError(writeErrorMessage(error)); }
    finally {
      mutating.current = false;
      setSavingTarget(null);
      // A partly saved edit still shows what did land.
      if (wrote) void reload({ silent: true });
    }
  }

  function setEmployeeActive(employee: SalaryEmployee, active: boolean) {
    if (mutating.current || !isOwner) return;
    if (active) {
      setActivationError('');
      setActivation({ employee, date: today, earliest: earliestActivationDate(employee, data.rates, today) });
      return;
    }
    const earliest = earliestDeactivationDate(employee, data.rates);
    setDeactivationError('');
    setDeactivation({ employee, earliest, date: summaries.get(employee.id)?.deactivatesOn ?? (today > earliest ? today : earliest) });
  }

  async function activateEmployee() {
    if (!activation || !isOwner || mutating.current) return;
    mutating.current = true;
    setSavingTarget('deactivate');
    setActivationError('');
    try {
      await postSalary(clubId, { action: 'set_active', employeeId: activation.employee.id, active: true, date: activation.date });
      setActivation(null);
      showToast(t('activated', { date: formatDateOnly(activation.date, locale) }));
      await reload({ silent: true });
    } catch (error) { setActivationError(writeErrorMessage(error)); }
    finally { mutating.current = false; setSavingTarget(null); }
  }

  function deactivationHint(employeeId: string, date: string) {
    const hints = [
      date < today && t('deactivationBackdatedHelp'),
      deactivationCancelsRates(data.rates, employeeId, date) && t('deactivationCancelsRatesHelp'),
    ].filter(Boolean);
    return hints.length > 0 ? hints.join(' ') : undefined;
  }

  async function deactivateEmployee() {
    if (!deactivation || !isOwner || mutating.current) return;
    mutating.current = true;
    setSavingTarget('deactivate');
    setDeactivationError('');
    try {
      await postSalary(clubId, { action: 'set_active', employeeId: deactivation.employee.id, active: false, date: deactivation.date });
      setDeactivation(null);
      showToast(t(deactivation.date > today ? 'deactivationScheduled' : 'deactivated'));
      await reload({ silent: true });
    } catch (error) { setDeactivationError(writeErrorMessage(error)); }
    finally { mutating.current = false; setSavingTarget(null); }
  }

  function requestDeletion(target: DeletionTarget) {
    setDeleteError('');
    setDeleteReason('');
    setDeletion(target);
  }

  function requestEmployeeDeletion(employee: SalaryEmployee) {
    // A settled balance (under one sum either way) is neither unpaid nor an advance.
    const balance = shownSalaryBalance(balances[employee.id] ?? []);
    requestDeletion({ id: employee.id, employeeId: employee.id, kind: 'employee', label: employee.name, unpaid: balance > 0 ? balance : undefined, advance: balance < 0 ? -balance : undefined });
  }

  async function deleteRecord() {
    const reason = deleteReason.trim();
    if (!deletion || !reason || !isOwner || mutating.current) return;
    mutating.current = true;
    setSavingTarget('delete');
    setDeleteError('');
    try {
      // Same route as every other payroll write, so it is logged and notified consistently.
      await postSalary(clubId, deletion.kind === 'employee'
        ? { action: 'delete_employee', employeeId: deletion.employeeId, reason }
        : { action: 'delete_record', employeeId: deletion.employeeId, recordId: deletion.id, kind: deletion.kind, reason });
      setDeletion(null);
      showToast(t('deletedSuccess'));
      // Deleting a rate can change accruals; an entry only changes entries.
      await (deletion.kind === 'entry' ? reloadEntries() : reload({ silent: true }));
    } catch (error) { setDeleteError(writeErrorMessage(error)); }
    finally { mutating.current = false; setSavingTarget(null); }
  }

  // Switches in place (the loaded data is reused) but keeps the address in step,
  // so a reload, a shared link or Back lands on the same tab.
  const changeView = (next: SalaryView) => {
    setView(next);
    window.history.pushState(null, '', VIEW_PATHS[next]);
  };
  const historySummary = historyEmployee && summaries.get(historyEmployee.id);
  const historyStatus = historySummary?.status;
  const historyDeactivation = historySummary?.deactivatedFrom ? `${t('deactivatedFrom')} ${formatDateOnly(historySummary.deactivatedFrom, locale)}`
    : historySummary?.deactivatesOn ? `${t('deactivatesOn')} ${formatDateOnly(historySummary.deactivatesOn, locale)}` : '';
  const pageTitle = employeeId ? historyEmployee?.name ?? t('history') : t(view === 'employees' ? 'employees' : view === 'history' ? 'history' : 'dailyOperations');
  // Club-wide due keeps one employee's overpayment from hiding what another is owed.
  // One employee's negative balance is an advance, shown like on their card.
  // Under one sum either way reads as settled (0).
  const dueValue = view === 'history' && employeeId ? shownSalaryBalance(historyMonths) : due;
  const isAdvance = dueValue < 0;
  const historyTotals = salaryEarnings(historyMonths);
  // One employee's debt, or every shown employee's on the club-wide history: loans (209) and
  // bar shortages charged to them (215). The card appears once anything was ever owed.
  const historyLoan = (employeeId ? (historyEmployee ? [historyEmployee] : []) : employees).reduce((sum, employee) => ({
    given: sum.given + (loans[employee.id]?.given ?? 0),
    shortagesCharged: sum.shortagesCharged + (loans[employee.id]?.shortagesCharged ?? 0),
    outstanding: sum.outstanding + (loans[employee.id]?.outstanding ?? 0),
    owedLoans: sum.owedLoans + (debtSplit[employee.id]?.loans ?? 0),
    owedShortages: sum.owedShortages + (debtSplit[employee.id]?.shortages ?? 0),
  }), { given: 0, shortagesCharged: 0, outstanding: 0, owedLoans: 0, owedShortages: 0 });
  const everOwed = historyLoan.given + historyLoan.shortagesCharged > 0;
  const money = (amount: number) => `${formatCurrency(amount)} ${tc('currency')}`;

  return (
    <div className="space-y-5">
      {/* One employee's history is a page of its own, reached from their card; the section tabs belong to the club-wide views. */}
      <PageHeader
        back={employeeId ? '/salaries/employees' : undefined}
        backLabel={t('employees')}
        title={pageTitle}
        meta={historyStatus && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={historyStatus === 'upcoming' ? 'info' : historyStatus === 'active' ? 'success' : 'neutral'}>{t(historyStatus)}</Badge>
            {historyDeactivation && <span className="text-sm text-gray-500">{historyDeactivation}</span>}
          </div>
        )}
        tabs={employeeId ? undefined : (
          <SectionTabs
            section="salaries"
            active={VIEW_PATHS[view]}
            // Switches in place: the loaded data is reused and `changeView` keeps the address in step.
            onSelect={(href) => {
              const next = SALARY_VIEWS.find((candidate) => VIEW_PATHS[candidate] === href);
              if (!next) return false;
              changeView(next);
              return true;
            }}
          />
        )}
      />

      {loadError && (
        <LoadErrorAlert retrying={loading} onRetry={() => void reload()}>
          {t('loadError')}
        </LoadErrorAlert>
      )}

      {/* After a failed load the totals are unknown, not zero. */}
      {!loadError && view === 'history' && (
        // One card per part of the balance; the recorded kinds narrow the transactions below to themselves.
        <div className={cn(salaryHistoryMetricGridClassName, everOwed && 'xl:grid-cols-6')}>
          <MetricCard
            label={t(isAdvance ? 'advance' : 'totalDue')}
            value={<MetricMoney amount={Math.abs(dueValue)} />}
            icon={Wallet}
            tone={dueValue > 0 ? 'warning' : 'default'}
            loading={loading}
          />
          <MetricCard
            onClick={() => showTransactions(null)}
            label={t('earnedTotal')}
            value={<MetricMoney amount={historyTotals.earned} />}
            trendLabel={`${t('kpiTotal')}: ${formatCurrency(historyTotals.kpi)} ${tc('currency')}`}
            icon={CalendarCheck}
            accent="success"
            loading={loading}
          />
          <MetricCard onClick={() => showTransactions('payment')} selected={historyKind === 'payment'} label={t('totalPaid')} value={<MetricMoney amount={historyTotals.paid} />} icon={Banknote} tone="primary" loading={loading} />
          <MetricCard onClick={() => showTransactions('bonus')} selected={historyKind === 'bonus'} label={t('bonusTotal')} value={<MetricMoney amount={historyTotals.bonus} />} icon={Gift} accent="info" loading={loading} />
          <MetricCard onClick={() => showTransactions('fine')} selected={historyKind === 'fine'} label={t('fineTotal')} value={<MetricMoney amount={historyTotals.fine} />} icon={ShieldAlert} tone={historyTotals.fine > 0 ? 'danger' : 'default'} accent="danger" loading={loading} />
          {everOwed && (
            <MetricCard
              onClick={() => showTransactions('loan')}
              selected={historyKind === 'loan'}
              label={t('loanOutstanding')}
              value={<MetricMoney amount={historyLoan.outstanding} />}
              trendLabel={historyLoan.shortagesCharged > 0
                ? t('owesSplit', { loans: money(historyLoan.owedLoans), shortages: money(historyLoan.owedShortages) })
                : t('loanGivenTotal', { amount: money(historyLoan.given) })}
              icon={HandCoins}
              tone={historyLoan.outstanding > 0 ? 'warning' : 'default'}
              loading={loading}
            />
          )}
        </div>
      )}

      {!loadError && view !== 'history' && (
        <div className={salaryMetricGridClassName}>
          <MetricCard
            href={view === 'employees' ? undefined : '/salaries/employees'}
            label={t('activeEmployees')}
            value={String(activeCount)}
            trendLabel={upcomingCount ? t('upcomingCount', { count: upcomingCount }) : undefined}
            icon={Users}
            loading={loading}
          />
          <MetricCard
            href={view === 'employees' ? '/salaries/history' : '/salaries/employees'}
            label={t(isAdvance ? 'advance' : 'totalDue')}
            value={<MetricMoney amount={Math.abs(dueValue)} />}
            icon={Wallet}
            loading={loading}
            tone={dueValue > 0 ? 'warning' : 'default'}
          />
          <MetricCard
            href="/salaries/history"
            label={t('earnedThisMonth')}
            value={<MetricMoney amount={thisMonth?.earned ?? 0} />}
            trendLabel={t('paidThisMonth', { amount: `${formatCurrency(thisMonth?.paid ?? 0)} ${tc('currency')}` })}
            icon={Banknote}
            loading={loading}
          />
        </div>
      )}

      {view !== 'employees' && (
        <Disclosure summary={t('howItWorks')} className="text-sm text-gray-700">
          <Card className="mt-2">
            <div className="space-y-2 leading-6 text-gray-600"><p>{t('baseHelp')}</p><p>{t('kpiHelp')}</p><p>{t('estimateHelp')}</p><p>{t('paymentHelp')}</p></div>
          </Card>
        </Disclosure>
      )}

      {!canEdit && <InlineAlert variant="info">{t('viewOnlyHelp')}</InlineAlert>}

      {canEdit && !isOwner && view === 'operations' && <InlineAlert variant="info">{t('ownerOnlySetupHelp')}</InlineAlert>}

      {canEdit && view === 'operations' && (
        <OperationsForms
          employees={employees}
          balances={balances}
          loans={loans}
          today={today}
          isOwner={isOwner}
          loading={loading}
          loadError={loadError}
          savingTarget={savingTarget}
          setupMode={setupMode}
          entrySelected={entrySelected}
          selectedEmployee={selectedEmployee}
          employeeForm={employeeForm}
          setEmployeeForm={setEmployeeForm}
          entryForm={entryForm}
          setEntryForm={setEntryForm}
          entryError={entryError}
          employeeError={employeeError}
          onSetupModeChange={changeSetupMode}
          onSelectSetupEmployee={selectSetupEmployee}
          onOpenEntry={openEntry}
          onSubmit={(event, dialog) => void save(event, dialog)}
        />
      )}

      {view === 'employees' && loading && !loadError && <PayrollGlanceSkeleton />}

      {view === 'employees' && !loading && !loadError && (
        <PayrollGlance employees={employees} activeIds={activeIds} balances={balances} today={today} />
      )}

      {view === 'employees' && (
        <EmployeesView
          employees={employees}
          summaries={summaries}
          month={today.slice(0, 7)}
          balances={balances}
          paidBySource={paidBySource}
          advancesPaid={advancesPaid}
          loans={loans}
          debtSplit={debtSplit}
          loanRepaidFromSalary={loanRepaidFromSalary}
          loading={loading}
          loadError={loadError}
          isOwner={isOwner}
          savingTarget={savingTarget}
          onEdit={openEmployeeEdit}
          onSetActive={setEmployeeActive}
          onDelete={requestEmployeeDeletion}
        />
      )}

      {view === 'history' && (
        <HistoryView
          employeeId={employeeId}
          historyEmployee={historyEmployee}
          employees={employees}
          rates={shownRates}
          entries={shownEntries}
          deleterNames={data.deleterNames}
          months={historyMonths}
          balances={balances}
          loading={loading}
          loadError={loadError}
          isOwner={isOwner}
          saving={saving}
          today={today}
          kindFilter={historyKind}
          onDelete={requestDeletion}
        />
      )}

      <ConfirmDialog
        open={Boolean(deletion) && isOwner}
        tone="danger"
        title={t(deletion?.kind === 'employee' ? 'deleteEmployeeTitle' : 'deleteTitle')}
        description={(
          <>
            <p className="mb-2 font-semibold text-gray-900">{deletion?.label}</p>
            <p>{t(deletion?.kind === 'employee' ? 'deleteEmployeeHelp' : deletion?.kind === 'rate' ? 'deleteRateHelp' : 'deleteEntryHelp')}</p>
            {deletion?.unpaid !== undefined && <p className="mt-2 font-semibold text-warning-600">{t('deleteEmployeeDue', { amount: `${formatCurrency(deletion.unpaid)} ${tc('currency')}` })}</p>}
            {deletion?.advance !== undefined && <p className="mt-2 font-semibold text-warning-600">{t('deleteEmployeeAdvance', { amount: `${formatCurrency(deletion.advance)} ${tc('currency')}` })}</p>}
            <Field label={t('deleteReason')} htmlFor="salary-delete-reason" required className="mt-3">
              <Textarea id="salary-delete-reason" required autoFocus maxLength={500} placeholder={t('deleteReasonPlaceholder')} value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} />
            </Field>
          </>
        )}
        confirmLabel={t('delete')}
        confirmDisabled={!deleteReason.trim()}
        loading={saving}
        error={deleteError || undefined}
        onConfirm={() => void deleteRecord()}
        onCancel={() => setDeletion(null)}
      />

      <ConfirmDialog
        open={deactivation !== null}
        title={deactivation ? `${t('deactivate')} · ${deactivation.employee.name}` : t('deactivate')}
        description={deactivation && (
          <div className="space-y-3">
            <p>{t('deactivateConfirm', { name: deactivation.employee.name })}</p>
            <Field label={t('deactivationDate')} hint={deactivationHint(deactivation.employee.id, deactivation.date)}>
              <DatePicker
                value={deactivation.date}
                min={deactivation.earliest}
                disabled={savingTarget === 'deactivate'}
                ariaLabel={t('deactivationDate')}
                onChange={(date) => setDeactivation({ ...deactivation, date })}
              />
            </Field>
          </div>
        )}
        confirmLabel={t('deactivate')}
        tone="danger"
        loading={savingTarget === 'deactivate'}
        error={deactivationError || undefined}
        onConfirm={() => void deactivateEmployee()}
        onCancel={() => { if (!mutating.current) setDeactivation(null); }}
      />

      <ConfirmDialog
        open={activation !== null}
        title={activation ? `${t('activate')} · ${activation.employee.name}` : t('activate')}
        description={activation && (
          <div className="space-y-3">
            <p>{t('activateConfirm', { name: activation.employee.name })}</p>
            <Field label={t('activationDate')} hint={activation.date < today ? t('activationBackdatedHelp') : undefined}>
              <DatePicker
                value={activation.date}
                min={activation.earliest}
                max={today}
                disabled={savingTarget === 'deactivate'}
                ariaLabel={t('activationDate')}
                onChange={(date) => setActivation({ ...activation, date })}
              />
            </Field>
          </div>
        )}
        confirmLabel={t('activate')}
        tone="primary"
        loading={savingTarget === 'deactivate'}
        error={activationError || undefined}
        onConfirm={() => void activateEmployee()}
        onCancel={() => { if (!mutating.current) setActivation(null); }}
      />

      <EmployeeEditDialog
        edit={isOwner ? employeeEdit : null}
        saving={savingTarget === 'employee' && employeeEdit !== null}
        error={editError}
        onChange={setEmployeeEdit}
        onClose={() => { if (!mutating.current) setEmployeeEdit(null); }}
        onSave={() => void saveEmployeeEdit()}
      />

      {toastElement}
    </div>
  );
}
