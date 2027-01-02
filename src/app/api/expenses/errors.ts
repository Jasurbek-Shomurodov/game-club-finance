import { isNoteRequiredError } from '@/lib/entryNote';
import { isBarMoneyOnlyError, isTerminalOwnerOnlyError } from '@/lib/paymentMethods';
import { isDayCollectedError } from '@/lib/supabase/dailyCashCollections';
import { isMonthClosedError } from '@/lib/supabase/monthCloses';

/**
 * Stable error codes returned by /api/expenses. The browser maps each code to a
 * translated message; raw database text is only logged on the server.
 */
export const EXPENSE_ERROR_CODES = [
  'UNAUTHORIZED',
  'INVALID_REQUEST',
  'NOTE_REQUIRED',
  'FORBIDDEN',
  'TERMINAL_OWNER_ONLY',
  'BAR_MONEY_ONLY',
  'PAYMENT_METHOD_DISABLED',
  'CHECK_FAILED',
  'REQUEST_CONFLICT',
  'INVALID_VALUES',
  'NOT_FOUND',
  'SALARY_PAYMENT_IMMUTABLE',
  'SHORTAGE_IMMUTABLE',
  'PRESET_UNAVAILABLE',
  'MONTH_CLOSED',
  'DAY_COLLECTED',
  'INSUFFICIENT_BALANCE',
  'RESERVE_INSUFFICIENT',
  'COLLECTED_INSUFFICIENT',
  'DOLLAR_COST_UNKNOWN',
  'SERVER_ERROR',
] as const;

export type ExpenseErrorCode = (typeof EXPENSE_ERROR_CODES)[number];

const ERRORS: Record<ExpenseErrorCode, { status: number; text: string }> = {
  UNAUTHORIZED: { status: 401, text: 'Unauthorized' },
  INVALID_REQUEST: { status: 400, text: 'Invalid expense data' },
  NOTE_REQUIRED: { status: 400, text: 'The note must have at least 3 words' },
  FORBIDDEN: { status: 403, text: 'Forbidden' },
  TERMINAL_OWNER_ONLY: { status: 403, text: 'Only a club owner can spend Terminal money' },
  BAR_MONEY_ONLY: { status: 409, text: 'Bar items are bought only with bar money, in cash' },
  PAYMENT_METHOD_DISABLED: { status: 400, text: 'Payment method is not enabled for this club' },
  CHECK_FAILED: { status: 400, text: 'The values were rejected' },
  REQUEST_CONFLICT: { status: 409, text: 'This request was already used for a different expense' },
  INVALID_VALUES: { status: 400, text: 'Invalid expense values' },
  NOT_FOUND: { status: 404, text: 'Expense not found' },
  SALARY_PAYMENT_IMMUTABLE: { status: 409, text: 'Salary payments can only be removed from Salaries' },
  SHORTAGE_IMMUTABLE: { status: 409, text: 'Cash shortages can only be removed from Owner Profit' },
  PRESET_UNAVAILABLE: { status: 409, text: 'The planned expense is archived or no longer matches this expense' },
  MONTH_CLOSED: { status: 409, text: 'This month is closed; only the owner can reopen it' },
  DAY_COLLECTED: { status: 409, text: 'The money for this day was collected; the day is closed' },
  INSUFFICIENT_BALANCE: { status: 409, text: 'The payment method or the bar till does not hold enough money for this expense' },
  RESERVE_INSUFFICIENT: { status: 409, text: 'The owner reserve holds less than this expense' },
  COLLECTED_INSUFFICIENT: { status: 409, text: 'Collected money holds less than this expense' },
  DOLLAR_COST_UNKNOWN: { status: 409, text: 'The dollars held have no purchase cost left to price this expense' },
  SERVER_ERROR: { status: 500, text: 'Expense change failed' },
};

/** Maps a database error to a stable code; anything unrecognised is a server fault. */
export function expenseErrorCode(error: { code?: string | null; message?: string | null; hint?: string | null }): ExpenseErrorCode {
  const message = error.message ?? '';
  // The 278 trigger: an owner closed the month, for every source.
  if (isMonthClosedError(error)) return 'MONTH_CLOSED';
  // The 097 trigger: the day's money was collected, so the day is closed.
  if (isDayCollectedError(error)) return 'DAY_COLLECTED';
  // The 108 trigger: a manual expense needs a note of at least 3 words.
  if (isNoteRequiredError(error)) return 'NOTE_REQUIRED';
  if (/salary payments cannot be (deleted|edited)/i.test(message)) return 'SALARY_PAYMENT_IMMUTABLE';
  // The 135 trigger: a shortage's expense moves and goes only with its shortage.
  if (error.hint === 'shortage_expense') return 'SHORTAGE_IMMUTABLE';
  // The 091 trigger: an archived, foreign or mismatched planned expense.
  if (/expense preset is not available|does not match its preset/i.test(message)) return 'PRESET_UNAVAILABLE';
  // The 136 trigger: the owner reserve holds less than this purchase.
  if (error.hint === 'reserve_insufficient') return 'RESERVE_INSUFFICIENT';
  // The 169 trigger: collected money holds less than this expense.
  if (error.hint === 'COLLECTED_INSUFFICIENT' || /insufficient collected money/i.test(message)) return 'COLLECTED_INSUFFICIENT';
  // The 184 trigger: the dollars held have no sums cost left (sold for more than they cost).
  if (error.hint === 'dollar_cost_unknown') return 'DOLLAR_COST_UNKNOWN';
  // The 146 trigger: the payment method or, for bar money, the bar till (255) does not hold that much money.
  if (error.hint === 'INSUFFICIENT_BALANCE' || /insufficient payment method balance/i.test(message)) return 'INSUFFICIENT_BALANCE';
  // The 262 trigger: only an owner of the club spends Terminal money.
  if (isTerminalOwnerOnlyError(error)) return 'TERMINAL_OWNER_ONLY';
  // The 276 trigger: Game Club money, or anything but cash, for the bar.
  if (isBarMoneyOnlyError(error)) return 'BAR_MONEY_ONLY';
  if (error.code === '42501') return 'FORBIDDEN';
  if (error.code === '23514') return 'CHECK_FAILED';
  if (error.code === '23505') return 'REQUEST_CONFLICT';
  if (error.code === 'P0001') return 'INVALID_VALUES';
  if (error.code === 'P0002') return 'NOT_FOUND';
  return 'SERVER_ERROR';
}

export function expenseErrorResponse(code: ExpenseErrorCode) {
  const { status, text } = ERRORS[code];
  return Response.json({ error: text, code }, { status });
}
