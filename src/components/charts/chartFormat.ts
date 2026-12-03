import { intlLocaleFor } from '@/lib/formatters';

// Weekday names live with every other date formatter in `@/lib/formatters`.
export { weekdayShortNames } from '@/lib/formatters';

const percentFormatters = new Map<string, Intl.NumberFormat>();

/** A 0-1 share as a whole percent in the app language ("42%", "42 %"). */
export function formatPercentShare(share: number, locale: string, digits = 0): string {
  const key = `${locale}:${digits}`;
  let formatter = percentFormatters.get(key);
  if (!formatter) {
    try {
      formatter = new Intl.NumberFormat(intlLocaleFor(locale), { style: 'percent', maximumFractionDigits: digits });
    } catch {
      formatter = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: digits });
    }
    percentFormatters.set(key, formatter);
  }
  return formatter.format(Number.isFinite(share) ? share : 0);
}
