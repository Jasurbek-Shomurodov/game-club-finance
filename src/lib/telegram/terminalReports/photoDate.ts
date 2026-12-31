import { shiftPaymentDate } from '@/lib/calculations/paymentDays';
import { paymentsWords, periodRange, type WrittenPeriod } from '../ownerBot/paymentsRequest';
import { MAX_DAYS_BACK } from './config';

/** Whether the words name one day, not a month or a range. */
function isOneDay(period: WrittenPeriod | null): period is Extract<WrittenPeriod, { kind: 'between' }> {
  if (period?.kind !== 'between' || JSON.stringify(period.from) !== JSON.stringify(period.to)) return false;
  return typeof period.from === 'string' || period.from.day !== null;
}

/**
 * The business date a photo's caption gives, read as `/payments` reads a day
 * (`31.12.2026`, `вчера`), or the club's current one (`today`) when it gives
 * none. Null when the words are no single day, or one that is in the future or
 * too long ago.
 */
export function photoDate(words: string, today: string): string | null {
  if (words === '') return today;
  const written = paymentsWords(words);
  if (!written || written.names.length > 0 || !isOneDay(written.period)) return null;
  const range = periodRange(written.period, today);
  return typeof range === 'string' || range.from < shiftPaymentDate(today, -MAX_DAYS_BACK) ? null : range.from;
}
