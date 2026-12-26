import { describe, expect, it, vi } from 'vitest';
import { categoricalColors, chartColors, paymentMethodColors } from '@/components/dashboard/ChartCard';
import { toDonutSlices, toPaymentMethodSlices } from './donutSlices';

const other = { key: 'other', label: 'Other' };
/** One more item than the palette has hues, so the two smallest fold into "other". */
const items = Array.from({ length: categoricalColors.length + 1 }, (_, index) => ({
  key: `c${index}`,
  label: `C${index}`,
  value: 100 - index,
}));

describe('toDonutSlices', () => {
  it('leaves the "other" slice plain without onSelectOther', () => {
    const onSelect = vi.fn();
    const slices = toDonutSlices(items, other, onSelect);
    const last = slices[slices.length - 1];
    expect(last.key).toBe('other');
    expect(last.onSelect).toBeUndefined();
    slices[0].onSelect?.();
    expect(onSelect).toHaveBeenCalledWith('c0');
  });

  it('opens the folded keys from the "other" slice', () => {
    const onSelectOther = vi.fn();
    const slices = toDonutSlices(items, other, vi.fn(), onSelectOther);
    slices[slices.length - 1].onSelect?.();
    const folded = items.slice(categoricalColors.length - 1).map((item) => item.key);
    expect(onSelectOther).toHaveBeenCalledWith(folded);
  });

  it('colours by rank in the categorical order', () => {
    const slices = toDonutSlices(items.slice(0, 3), other);
    expect(slices.map((slice) => slice.color)).toEqual(categoricalColors.slice(0, 3));
  });
});

describe('toPaymentMethodSlices', () => {
  it('gives each payment method its own colour whatever its rank', () => {
    // Card is the largest here, cash the smallest: the colours still follow the method.
    const slices = toPaymentMethodSlices([
      { key: 'card', label: 'Card', value: 300 },
      { key: 'playstation', label: 'PlayStation', value: 200 },
      { key: 'terminal', label: 'Terminal', value: 150 },
      { key: 'cash', label: 'Cash', value: 100 },
      { key: 'qr', label: 'QR', value: 50 },
    ], other);
    const colorOf = Object.fromEntries(slices.map((slice) => [slice.key, slice.color]));
    expect(colorOf).toEqual(paymentMethodColors);
  });

  it('keeps a method colour when another method is missing', () => {
    const slices = toPaymentMethodSlices([{ key: 'card', label: 'Card', value: 1 }], other);
    expect(slices[0].color).toBe(paymentMethodColors.card);
  });

  it('uses the shared colours: cash teal, terminal magenta, card lime, PlayStation pink, QR apart from them', () => {
    expect(paymentMethodColors).toEqual({
      cash: 'rgb(var(--c-viz-1))',
      terminal: 'rgb(var(--c-viz-2))',
      card: 'rgb(var(--c-viz-3))',
      playstation: chartColors.playstation,
      qr: 'rgb(var(--c-viz-4))',
    });
    expect(chartColors.playstation).toBe('rgb(var(--c-pink-500))');
  });
});

describe('chartColors', () => {
  it('leads with the accent, and the game club is the same blue', () => {
    expect(chartColors.primary).toBe('rgb(var(--c-accent-500))');
    expect(chartColors.club).toBe(chartColors.primary);
    expect(chartColors.bar).toBe('rgb(var(--c-orange-500))');
  });
});
