import { isNoteRequiredError } from '@/lib/entryNote';
import { isTerminalOwnerOnlyError } from '@/lib/paymentMethods';
import { isDayCollectedError } from '@/lib/supabase/dailyCashCollections';
import { isMonthClosedError } from '@/lib/supabase/monthCloses';
import { isInsufficientBalanceError } from '@/lib/supabase/errors';

/**
 * Stable error codes returned by /api/exchanges. The browser maps each code to
 * a translated message; raw database text is only logged on the server.
 */
export const EXCHANGE_ERROR_CODES = [
  'UNAUTHORIZED',
  'INVALID_REQUEST',
  'NOTE_REQUIRED',
  'FORBIDDEN',
  'TERMINAL_OWNER_ONLY',
  'PAYMENT_METHOD_DISABLED',
  'REQUEST_CONFLICT',
  'NOT_FOUND',
  'NOT_AVAILABLE',
  'MONTH_CLOSED',
  'DAY_COLLECTED',
  'INSUFFICIENT_BALANCE',
  'RESERVE_USED',
  'SERVER_ERROR',
] as const;

export type ExchangeErrorCode = (typeof EXCHANGE_ERROR_CODES)[number];

const ERRORS: Record<ExchangeErrorCode, { status: number; text: string }> = {
  UNAUTHORIZED: { status: 401, text: 'Unauthorized' },
  INVALID_REQUEST: { status: 400, text: 'Invalid exchange data' },
  NOTE_REQUIRED: { status: 400, text: 'The note must have at least 3 words' },
  FORBIDDEN: { status: 403, text: 'Forbidden' },
  TERMINAL_OWNER_ONLY: { status: 403, text: 'Only a club owner can spend Terminal money' },
  PAYMENT_METHOD_DISABLED: { status: 400, text: 'Payment method is not enabled for this club' },
  REQUEST_CONFLICT: { status: 409, text: 'This request was already used for a different exchange' },
  NOT_FOUND: { status: 404, text: 'Exchange not found' },
  NOT_AVAILABLE: { status: 503, text: 'Exchanges are not set up in the database yet' },
  MONTH_CLOSED: { status: 409, text: 'This month is closed; only the owner can reopen it' },
  DAY_COLLECTED: { status: 409, text: 'The money for this day was collected; the day is closed' },
  INSUFFICIENT_BALANCE: { status: 409, text: 'The payment method does not hold enough money for this exchange' },
  RESERVE_USED: { status: 409, text: 'The money this reserve exchange moved was already spent or returned' },
  SERVER_ERROR: { status: 500, text: 'Exchange failed' },
};

/** Maps a database error to a stable code; anything unrecognised is a server fault. */
export function exchangeErrorCode(error: { code?: string | null; message?: string | null; hint?: string | null }): ExchangeErrorCode {
  const message = error.message ?? '';
  // The 278 trigger: an owner closed the month.
  if (isMonthClosedError(error)) return 'MONTH_CLOSED';
  // The 097 trigger: the exchange's day was collected, so the day is closed.
  if (isDayCollectedError(error)) return 'DAY_COLLECTED';
  // The 108 trigger: an exchange needs a note of at least 3 words.
  if (isNoteRequiredError(error)) return 'NOTE_REQUIRED';
  // The 144 and 146 checks: the exchange (or its deletion) would leave a method negative.
  if (isInsufficientBalanceError(error)) return 'INSUFFICIENT_BALANCE';
  // 170: undoing an exchange inside the reserve whose dollars or sums were already used.
  if (error.hint === 'reserve_already_used') return 'RESERVE_USED';
  if (/not enabled for this club/i.test(message)) return 'PAYMENT_METHOD_DISABLED';
  if (/could not find the function|does not exist/i.test(message) || error.code === 'PGRST202') return 'NOT_AVAILABLE';
  // The 262 trigger: only an owner of the club spends Terminal money.
  if (isTerminalOwnerOnlyError(error)) return 'TERMINAL_OWNER_ONLY';
  if (error.code === '42501') return 'FORBIDDEN';
  if (error.code === '23505') return 'REQUEST_CONFLICT';
  if (error.code === 'P0002') return 'NOT_FOUND';
  if (error.code === 'P0001' || error.code === '22007' || error.code === '22008') return 'INVALID_REQUEST';
  return 'SERVER_ERROR';
}

export function exchangeErrorResponse(code: ExchangeErrorCode) {
  const { status, text } = ERRORS[code];
  return Response.json({ error: text, code }, { status });
}
