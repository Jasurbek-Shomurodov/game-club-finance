import { rankShares, type ShareItem } from '@/lib/calculations/insights';
import { categoricalColors, chartColors, paymentMethodColor } from '@/components/dashboard/ChartCard';
import type { DonutSlice } from './DonutBreakdown';

/**
 * Ranked donut slices in the fixed categorical order, the tail folded into a
 * grey "other" slice, so every donut on every page colours the same way.
 * `onSelectOther` makes the "other" slice tappable too: it gets the keys folded into it.
 * `fixedColor` gives a slice its own colour whatever its rank (a payment
 * method); slices it leaves out take the categorical order.
 */
export function toDonutSlices(
  items: readonly ShareItem[],
  other: { key: string; label: string },
  onSelect?: (key: string) => void,
  onSelectOther?: (keys: string[]) => void,
  fixedColor?: (key: string) => string | undefined,
): DonutSlice[] {
  let colorIndex = 0;
  return rankShares(items, categoricalColors.length, other).map((slice) => ({
    key: slice.key,
    label: slice.label,
    value: slice.value,
    share: slice.share,
    color: slice.other ? chartColors.gray : fixedColor?.(slice.key) ?? categoricalColors[colorIndex++],
    onSelect: slice.other
      ? (onSelectOther ? () => onSelectOther(slice.keys ?? []) : undefined)
      : (onSelect ? () => onSelect(slice.key) : undefined),
  }));
}

/** Donut slices of payment methods (cash, terminal, card, PlayStation), each in its own fixed colour. */
export function toPaymentMethodSlices(
  items: readonly ShareItem[],
  other: { key: string; label: string },
  onSelect?: (key: string) => void,
): DonutSlice[] {
  return toDonutSlices(items, other, onSelect, undefined, paymentMethodColor);
}
