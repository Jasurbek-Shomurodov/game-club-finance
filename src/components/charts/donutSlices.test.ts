import { describe, expect, it, vi } from 'vitest';
import { categoricalColors } from '@/components/dashboard/ChartCard';
import { toDonutSlices } from './donutSlices';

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
});
