'use client';

import { useTranslations } from 'next-intl';
import { DEFAULT_KPI_BASIS, isEmployeeLoan, isSalaryAdvance, type KpiBasis, type SalaryEntry, type SalaryRate } from '@/lib/calculations/salaries';
import type { SalaryRateSummary } from '@/lib/calculations/salaryOverview';
import { formatCurrency } from '@/lib/formatters';
import { isSalaryErrorCode, type SalaryErrorCode } from '@/app/api/salaries/errors';
import { mutateFinanceRequest } from '@/lib/supabase/client';

/** Message keys of each KPI basis: option label, field hint and short summary. */
export const KPI_BASIS_LABELS = {
  overall_profit: { option: 'kpiBasisOverall', help: 'kpiBasisOverallHelp', short: 'kpiBasisOverallShort' },
  owner_profit: { option: 'kpiBasisOwner', help: 'kpiBasisOwnerHelp', short: 'kpiBasisOwnerShort' },
  game_club_income: { option: 'kpiBasisIncome', help: 'kpiBasisIncomeHelp', short: 'kpiBasisIncomeShort' },
} as const satisfies Record<KpiBasis, { option: string; help: string; short: string }>;

/** Choosing Game Club income locks the pools to the Game Club alone. */
export const kpiBasisChange = (basis: KpiBasis) => (basis === 'game_club_income'
  ? { kpi_basis: basis, kpi_game_club: true, kpi_bar: false }
  : { kpi_basis: basis });

export const employeeRoles = ['Manager', 'Admin', 'Cleaner'] as const;

export function knownEmployeeRole(value: string) {
  return employeeRoles.find((role) => role.toLowerCase() === value.trim().toLowerCase());
}

export type SetupMode = 'new' | 'salary' | 'kpi' | 'profile';
/** A kind of recorded entry the history list can be narrowed to. */
/** `loan` covers loans given and their repayments (migration 209). */
export type HistoryKindFilter = 'payment' | 'bonus' | 'fine' | 'loan';

export type SalaryView = 'operations' | 'employees' | 'history';
/**
 * A kind the record form offers. `advance` is a form kind only: it is stored
 * as a payment marked `is_advance` (migration 197), allowed above the balance.
 * `loan` is a form kind too: a payment marked `is_loan` (migration 209), money
 * lent to the employee that is not salary.
 */
export type EntryKind = SalaryEntry['kind'] | 'advance' | 'loan';
export type SavingTarget = 'entry' | 'employee' | 'deactivate' | 'delete';
export type DeletionTarget = { id: string; employeeId: string; kind: 'entry' | 'rate' | 'employee'; label: string; unpaid?: number; advance?: number };

/** Rate shown for an employee, the rate in force today, and the resulting status. */
export type EmployeeRateSummary = SalaryRateSummary;

export class SalaryRequestError extends Error {
  /** `max`: the most the route allows, with `PAYMENT_ABOVE_BALANCE` (SAL-R39). */
  constructor(message: string, readonly code: SalaryErrorCode | null, readonly max: number | null = null) {
    super(message);
  }
}

export async function postSalary(clubId: string, body: Record<string, unknown>) {
  // A salary write also inserts an expense; clear the browser read cache so the
  // page's reload and other screens see it instead of a cached response.
  const response = await mutateFinanceRequest('/api/salaries', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clubId, ...body }),
  });
  const payload = await response.json().catch(() => null) as { error?: string; code?: string | null; max?: unknown } | null;
  if (!response.ok) {
    const code = isSalaryErrorCode(payload?.code) ? payload.code : response.status === 403 ? 'FORBIDDEN' : null;
    const max = typeof payload?.max === 'number' && Number.isFinite(payload.max) ? payload.max : null;
    throw new SalaryRequestError(payload?.error ?? `HTTP ${response.status}`, code, max);
  }
}

const ERROR_KEYS: Record<Exclude<SalaryErrorCode, 'FORBIDDEN' | 'MONTH_CLOSED' | 'TERMINAL_OWNER_ONLY' | 'CHECK_FAILED' | 'PAYMENT_ABOVE_BALANCE' | 'SERVER_ERROR'>, string> = {
  UNAUTHORIZED: 'errors.unauthorized',
  INVALID_REQUEST: 'errors.invalidRequest',
  OWNER_ONLY: 'errors.ownerOnly',
  PAYMENT_METHOD_DISABLED: 'errors.paymentMethodDisabled',
  REQUEST_CONFLICT: 'errors.requestConflict',
  INVALID_DATE: 'errors.invalidDate',
  INVALID_VALUES: 'errors.invalidValues',
  NOT_FOUND: 'errors.notFound',
  SETTINGS_MISSING: 'errors.settingsMissing',
  LAST_RATE: 'errors.lastRate',
  EMPLOYEE_ACTIVE: 'errors.employeeActive',
  DAY_COLLECTED: 'errors.dayCollected',
  INSUFFICIENT_BALANCE: 'errors.insufficientBalance',
  ALREADY_ABSENT: 'errors.alreadyAbsent',
  ADVANCE_UNAVAILABLE: 'errors.advanceUnavailable',
  LOAN_UNAVAILABLE: 'errors.loanUnavailable',
  LOAN_REPAYMENT_TOO_LARGE: 'errors.loanRepaymentTooLarge',
  LOAN_HAS_REPAYMENTS: 'errors.loanHasRepayments',
  EMPLOYEE_HAS_LOAN: 'errors.employeeHasLoan',
  RESERVE_OWNER_ONLY: 'errors.reserveOwnerOnly',
  RESERVE_INSUFFICIENT: 'errors.reserveInsufficient',
  COLLECTION_FORBIDDEN: 'errors.collectionForbidden',
  COLLECTED_INSUFFICIENT: 'errors.collectedInsufficient',
  PAID_FROM_UNAVAILABLE: 'errors.paidFromUnavailable',
};

/** Delete reasons the database writes itself, mapped to their translated text. */
const SYSTEM_DELETE_REASONS: Record<string, string> = {
  'Replaced by a backdated salary change': 'systemDeleteReasons.backdatedChange',
  'Deactivation date changed': 'systemDeleteReasons.deactivationDateChanged',
  'Replaced by activation': 'systemDeleteReasons.replacedByActivation',
};

/** Translated labels and messages shared by the salary views. */
export function useSalaryText() {
  const t = useTranslations('salaries');
  const tc = useTranslations('common');
  return {
    roleLabel: (value: string) => {
      const known = knownEmployeeRole(value);
      return known ? t(`roles.${known}`) : value || t('noRole');
    },
    kpiSummary: (rate: Pick<SalaryRate, 'kpi_basis' | 'kpi_game_club' | 'kpi_bar'> | undefined) => {
      const pools = [(rate?.kpi_game_club ?? true) && t('poolGameClub'), (rate?.kpi_bar ?? true) && t('poolBar')].filter(Boolean).join(' + ');
      return `${t(KPI_BASIS_LABELS[rate?.kpi_basis ?? DEFAULT_KPI_BASIS].short)} · ${pools}`;
    },
    currency: (value: number) => `${formatCurrency(value)} ${tc('currency')}`,
    /** A delete reason as shown: one the database wrote is translated, one a person typed stays as typed. */
    deleteReasonText: (reason: string) => (SYSTEM_DELETE_REASONS[reason] ? t(SYSTEM_DELETE_REASONS[reason]) : reason),
    /** What a recorded entry is called: an advance is a payment, named Advance. */
    entryKindLabel: (entry: Pick<SalaryEntry, 'kind' | 'is_advance' | 'is_loan'>) => t(isEmployeeLoan(entry) ? 'loanKind' : isSalaryAdvance(entry) ? 'advanceKind' : entry.kind),
    /** A record-form kind's label. */
    formKindLabel: (kind: EntryKind) => t(kind === 'advance' ? 'advanceKind' : kind === 'loan' ? 'loanKind' : kind),
    /** Maps a stable API error code to a translated message; database text is never shown. */
    writeErrorMessage: (error: unknown) => {
      console.error('Salary write failed', error);
      const code = error instanceof SalaryRequestError ? error.code : null;
      if (code === 'FORBIDDEN') return t('permissionError');
      if (code === 'MONTH_CLOSED') return t('errors.monthClosed');
      if (code === 'TERMINAL_OWNER_ONLY') return tc('terminalOwnerOnly');
      if (code === 'CHECK_FAILED') return t('checkError');
      // Someone paid the employee meanwhile, or the balance changed: the route names what is left (SAL-R39).
      if (code === 'PAYMENT_ABOVE_BALANCE') return t('paymentExceedsBalance', { max: formatCurrency((error as SalaryRequestError).max ?? 0), currency: tc('currency') });
      if (code && code !== 'SERVER_ERROR') return t(ERROR_KEYS[code]);
      return t('saveError');
    },
  };
}
