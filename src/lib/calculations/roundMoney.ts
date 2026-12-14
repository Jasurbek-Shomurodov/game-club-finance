/**
 * A money figure to the tiyin (2 decimals), the finest amount any screen,
 * export or message shows. The one rounding rule for money (decision D6,
 * docs/plans/close-known-differences.md): each figure is rounded once, at its
 * end, so two surfaces that add the same rows in a different order (or in SQL)
 * land on the same number instead of neighbouring doubles. A period's total is
 * computed in one pass over its rows, never by adding figures already rounded
 * per day: those can be a tiyin off (the Monthly Report's day column, MR-R06).
 * Whole-sum rules of forms and limits (`wholeSums`) are a different thing.
 * Never gives -0.
 */
export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100 + 0;
}

/** Every money field of `figures` named in `keys` rounded by `roundMoney`; the other fields as they are. */
export function roundMoneyFields<T extends object, K extends keyof T>(figures: T, keys: readonly K[]): T {
  const rounded = { ...figures };
  for (const key of keys) {
    const value = figures[key];
    if (typeof value === 'number') rounded[key] = roundMoney(value) as T[K];
  }
  return rounded;
}
