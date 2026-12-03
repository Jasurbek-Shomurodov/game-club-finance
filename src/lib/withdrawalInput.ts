import { formatCurrencyInput, parseCurrencyInput } from './formatters';

/**
 * The most a form may offer from a money limit: the whole sums it can actually
 * give, rounded down. A balance can hold a fraction (bar money carries
 * weighted-average stock costs) while every amount entered is whole, and the
 * database refuses anything above the fractional figure, so the nearest-sum
 * rounding of `formatCurrency` would offer one sum too many. Hints, "All"
 * prefills, caps and checks all use this figure. Anything that is not a finite
 * number gives nothing.
 */
export function wholeSumLimit(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

export function clampWithdrawalInput(value: string, available: number): string {
  if (!value.replace(/\D/g, '')) return '';
  return formatCurrencyInput(Math.min(parseCurrencyInput(value), wholeSumLimit(available)));
}
