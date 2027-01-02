import { isTerminalOwnerOnlyError } from '@/lib/paymentMethods';
import { isDayCollectedError } from '@/lib/supabase/dailyCashCollections';
import { isMonthClosedError } from '@/lib/supabase/monthCloses';
import { isInsufficientBalanceError } from '@/lib/supabase/errors';

/**
 * Stable error codes returned by POST /api/salaries. The browser maps each code
 * to a translated message; raw database text is only logged on the server.
 */
export const SALARY_ERROR_CODES = [
  'UNAUTHORIZED',
  'INVALID_REQUEST',
  'FORBIDDEN',
  'OWNER_ONLY',
  'TERMINAL_OWNER_ONLY',
  'CHECK_FAILED',
  'PAYMENT_METHOD_DISABLED',
  'REQUEST_CONFLICT',
  'INVALID_DATE',
  'INVALID_VALUES',
  'NOT_FOUND',
  'SETTINGS_MISSING',
  'LAST_RATE',
  'EMPLOYEE_ACTIVE',
  'MONTH_CLOSED',
  'DAY_COLLECTED',
  'INSUFFICIENT_BALANCE',
  'ALREADY_ABSENT',
  'ADVANCE_UNAVAILABLE',
  'LOAN_UNAVAILABLE',
  'LOAN_REPAYMENT_TOO_LARGE',
  'LOAN_HAS_REPAYMENTS',
  'EMPLOYEE_HAS_LOAN',
  'RESERVE_OWNER_ONLY',
  'RESERVE_INSUFFICIENT',
  'COLLECTION_FORBIDDEN',
  'COLLECTED_INSUFFICIENT',
  'PAID_FROM_UNAVAILABLE',
  'PAYMENT_ABOVE_BALANCE',
  'SERVER_ERROR',
] as const;

export type SalaryErrorCode = (typeof SALARY_ERROR_CODES)[number];

export const SALARY_ERROR_TEXT: Record<SalaryErrorCode, string> = {
  UNAUTHORIZED: 'Unauthorized',
  INVALID_REQUEST: 'Invalid salary request',
  FORBIDDEN: 'Salary editing access is required',
  OWNER_ONLY: 'Only a club owner can change payroll terms',
  TERMINAL_OWNER_ONLY: 'Only a club owner can spend Terminal money',
  CHECK_FAILED: 'The values were rejected',
  PAYMENT_METHOD_DISABLED: 'Payment method is not enabled for this club',
  REQUEST_CONFLICT: 'This request was already used for a different entry',
  INVALID_DATE: 'Invalid payroll date',
  INVALID_VALUES: 'Invalid salary values',
  NOT_FOUND: 'Salary record not found',
  SETTINGS_MISSING: 'Employee salary settings are missing',
  LAST_RATE: 'The last salary rate cannot be deleted',
  EMPLOYEE_ACTIVE: 'Deactivate the employee first',
  MONTH_CLOSED: 'This changes a closed month; only the owner can reopen it',
  DAY_COLLECTED: 'The money for this day was collected; the day is closed',
  INSUFFICIENT_BALANCE: 'The payment method or the bar till does not hold enough money for this payment',
  ALREADY_ABSENT: 'The employee is already marked absent on this day',
  ADVANCE_UNAVAILABLE: 'Salary advances need a database update first',
  LOAN_UNAVAILABLE: 'Employee loans need a database update first',
  LOAN_REPAYMENT_TOO_LARGE: 'The repayment is above what the employee owes',
  LOAN_HAS_REPAYMENTS: 'Repayments cover this debt; delete them first',
  EMPLOYEE_HAS_LOAN: 'This employee still owes on a loan or a bar shortage',
  RESERVE_OWNER_ONLY: 'Only a club owner can pay from the reserve',
  RESERVE_INSUFFICIENT: 'The reserve holds less than this payment',
  COLLECTION_FORBIDDEN: 'Collection access is required to pay from collected money',
  COLLECTED_INSUFFICIENT: 'Collected money holds less than this payment',
  PAID_FROM_UNAVAILABLE: 'Paying from the reserve or collected money needs a database update first',
  PAYMENT_ABOVE_BALANCE: 'The payment is above the employee\'s balance; record an advance for more',
  SERVER_ERROR: 'Salary change failed',
};

const STATUS: Record<SalaryErrorCode, number> = {
  UNAUTHORIZED: 401,
  INVALID_REQUEST: 400,
  FORBIDDEN: 403,
  OWNER_ONLY: 403,
  TERMINAL_OWNER_ONLY: 403,
  CHECK_FAILED: 400,
  PAYMENT_METHOD_DISABLED: 400,
  REQUEST_CONFLICT: 409,
  INVALID_DATE: 400,
  INVALID_VALUES: 400,
  NOT_FOUND: 404,
  SETTINGS_MISSING: 409,
  LAST_RATE: 409,
  EMPLOYEE_ACTIVE: 409,
  MONTH_CLOSED: 409,
  DAY_COLLECTED: 409,
  INSUFFICIENT_BALANCE: 409,
  ALREADY_ABSENT: 409,
  ADVANCE_UNAVAILABLE: 409,
  LOAN_UNAVAILABLE: 409,
  LOAN_REPAYMENT_TOO_LARGE: 409,
  LOAN_HAS_REPAYMENTS: 409,
  EMPLOYEE_HAS_LOAN: 409,
  RESERVE_OWNER_ONLY: 403,
  RESERVE_INSUFFICIENT: 409,
  COLLECTION_FORBIDDEN: 403,
  COLLECTED_INSUFFICIENT: 409,
  PAID_FROM_UNAVAILABLE: 409,
  PAYMENT_ABOVE_BALANCE: 409,
  SERVER_ERROR: 500,
};

export function isSalaryErrorCode(value: unknown): value is SalaryErrorCode {
  return typeof value === 'string' && (SALARY_ERROR_CODES as readonly string[]).includes(value);
}

/** Maps a payroll RPC error to a stable code; anything unrecognised is a server fault. */
export function salaryErrorCode(error: { code?: string | null; message?: string | null; hint?: string | null }): SalaryErrorCode {
  const message = error.message ?? '';
  // The 278 trigger: an owner closed the month, or the one whose stock a shortage charge lowered.
  if (isMonthClosedError(error)) return 'MONTH_CLOSED';
  // The 097 trigger: the payment's day was collected, so the day is closed.
  if (isDayCollectedError(error)) return 'DAY_COLLECTED';
  // The 146 trigger: the payment would leave its method, or the bar till (255), negative on some day.
  if (isInsufficientBalanceError(error)) return 'INSUFFICIENT_BALANCE';
  // Migration 209: a repayment above the loan left, and a loan whose repayments would outlive it.
  if (error.hint === 'loan_repayment_too_large') return 'LOAN_REPAYMENT_TOO_LARGE';
  if (error.hint === 'loan_has_repayments') return 'LOAN_HAS_REPAYMENTS';
  if (error.hint === 'employee_has_loan') return 'EMPLOYEE_HAS_LOAN';
  // Migration 212 pays from the reserve (136/155) or from collected money (169/201) under their own checks.
  if (error.hint === 'reserve_insufficient') return 'RESERVE_INSUFFICIENT';
  if (error.hint === 'COLLECTED_INSUFFICIENT' || /insufficient collected money/i.test(message)) return 'COLLECTED_INSUFFICIENT';
  // The 262 trigger: only an owner of the club spends Terminal money.
  if (isTerminalOwnerOnlyError(error)) return 'TERMINAL_OWNER_ONLY';
  if (error.code === '42501' && /spend the reserve/i.test(message)) return 'RESERVE_OWNER_ONLY';
  if (error.code === '42501' && /collection access/i.test(message)) return 'COLLECTION_FORBIDDEN';
  if (error.code === '42501') return /club owner/i.test(message) ? 'OWNER_ONLY' : 'FORBIDDEN';
  if (error.code === '23514') return 'CHECK_FAILED';
  // The 153 one-absence-per-day index, reached only by a concurrent duplicate.
  if (error.code === '23505') return /absence/i.test(message) ? 'ALREADY_ABSENT' : 'REQUEST_CONFLICT';
  // Payroll RPCs raise plain exceptions (P0001) for business-rule rejections.
  if (error.code && error.code !== 'P0001') return 'SERVER_ERROR';
  if (/already marked absent/i.test(message)) return 'ALREADY_ABSENT';
  if (/payment method is not enabled/i.test(message)) return 'PAYMENT_METHOD_DISABLED';
  if (/already been used for a different entry/i.test(message)) return 'REQUEST_CONFLICT';
  if (/invalid payroll date|cannot start before|cannot start after|must start on the current business date|must start on or after/i.test(message)) return 'INVALID_DATE';
  if (/does not belong to this club/i.test(message)) return 'NOT_FOUND';
  if (/settings are missing/i.test(message)) return 'SETTINGS_MISSING';
  if (/last salary rate cannot be deleted/i.test(message)) return 'LAST_RATE';
  if (/deactivate the employee before/i.test(message)) return 'EMPLOYEE_ACTIVE';
  if (/^invalid /i.test(message)) return 'INVALID_VALUES';
  return error.code === 'P0001' ? 'INVALID_VALUES' : 'SERVER_ERROR';
}

/** `max`: the most the route allows, sent with `PAYMENT_ABOVE_BALANCE` so the form can name it. */
export function salaryErrorResponse(code: SalaryErrorCode, details: { max?: number } = {}) {
  return Response.json({ error: SALARY_ERROR_TEXT[code], code, ...details }, { status: STATUS[code] });
}
