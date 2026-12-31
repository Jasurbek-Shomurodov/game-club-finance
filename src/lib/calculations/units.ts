import type { ProductUnit } from '@/types';

/** The units a bar product can be counted in (migration 263), pieces first. */
export const PRODUCT_UNITS: readonly ProductUnit[] = ['pcs', 'g', 'ml'];

export interface MeasuredAmount {
  quantity: number;
  /** What it is counted in; absent means pieces. */
  unit?: ProductUnit;
}

/**
 * Amounts added up per unit, pieces first: grams never join pieces. Units with
 * nothing are left out; nothing at all is 0 pieces, so a total always has one.
 */
export function amountsByUnit(items: readonly MeasuredAmount[]): Required<MeasuredAmount>[] {
  const totals = PRODUCT_UNITS.flatMap((unit) => {
    // Thousandths: a shortage split between people carries three decimals.
    const quantity = Math.round(items.reduce((sum, item) => ((item.unit ?? 'pcs') === unit ? sum + item.quantity : sum), 0) * 1000) / 1000;
    return quantity === 0 ? [] : [{ unit, quantity }];
  });
  return totals.length > 0 ? totals : [{ unit: 'pcs', quantity: 0 }];
}

/** `{ unit }` for what is not counted in pieces, nothing otherwise: a record of pieces stays as it was before 263. */
export const measuredIn = (unit: unknown): { unit?: ProductUnit } => (unit === 'g' || unit === 'ml' ? { unit } : {});
