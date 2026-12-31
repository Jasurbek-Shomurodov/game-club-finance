import { describe, expect, it } from 'vitest';
import { deliveryCounts, deliveryLineTotal, deliveryTotal, isRecordedLine, isUnusualUnitCost } from './barDelivery';

const line = (productId: string, quantity: number, unitCost: number) => ({ productId, quantity, unitCost });

describe('a bar delivery', () => {
  it('costs quantity × unit cost, without float noise', () => {
    expect(deliveryLineTotal(line('cola', 3, 2108.42))).toBe(6325.26);
    expect(deliveryTotal([line('cola', 3, 0.1), line('fanta', 1, 0.2)])).toBe(0.5);
    expect(deliveryTotal([line('cola', 24, 8500), line('fanta', 12, 7000)])).toBe(288_000);
    expect(deliveryTotal([])).toBe(0);
  });

  it('counts a product on two lines once and all of its units', () => {
    expect(deliveryCounts([line('cola', 3, 1), line('cola', 2, 2), line('fanta', 1, 1)])).toEqual({ products: 2, units: 6 });
  });

  it('finds a unit cost more than 30% from the average unusual, either way', () => {
    expect([700, 1000, 1300].map((cost) => isUnusualUnitCost(cost, 1000))).toEqual([false, false, false]);
    expect([699, 1301].map((cost) => isUnusualUnitCost(cost, 1000))).toEqual([true, true]);
    expect(isUnusualUnitCost(5000, 0)).toBe(false);
  });

  it('recognises a line that is already recorded', () => {
    const recorded = [line('cola', 24, 8500)];
    expect(isRecordedLine(line('cola', 24, 8500), recorded)).toBe(true);
    for (const other of [line('fanta', 24, 8500), line('cola', 23, 8500), line('cola', 24, 8501)]) expect(isRecordedLine(other, recorded)).toBe(false);
  });

  it('recognises a weighed line by what the whole of it cost', () => {
    const recorded = [line('sugar', 5000, 12.5)];
    expect(isRecordedLine(line('sugar', 5000, 12.50001), recorded, true)).toBe(true);
    // 62 500 and 62 520 UZS: the same to a hundredth of a sum a gram, another purchase all the same.
    expect(isRecordedLine(line('sugar', 5000, 12.504), recorded, true)).toBe(false);
  });
});
