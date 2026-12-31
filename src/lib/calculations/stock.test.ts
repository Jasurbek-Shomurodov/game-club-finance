import { describe, it, expect } from 'vitest';
import {
  calculateStockOpeningBalances,
  calculateSoldQuantity,
  calculateClosingStockFromSold,
  calculateBarIncome,
  calculateBarCost,
  calculateBarProfit,
  calculateDirectSalesSummary,
  calculateStockCountSummary,
  calculateWeightedAverageCost,
  calculateClosingStockDefaults,
  calculateAvailableStock,
  validateStockAvailability,
  isWholePositiveStockQuantity,
  isLowStock,
  listLowStockProducts,
  LOW_STOCK_DEFAULT,
  normalizeGiveawayQuantity,
  stockLevel,
  summarizeStockRow,
  summarizeStockRows,
  sumStockUnitsLeft,
unitCostOfTotal,
  ingredientOpeningBeforeCounts,
} from './stock';

describe('calculateSoldQuantity', () => {
  it('returns correct sold quantity', () => {
    expect(calculateSoldQuantity(100, 20, 80)).toBe(40);
  });

  it('returns 0 when closing stock exceeds opening + added', () => {
    expect(calculateSoldQuantity(10, 0, 20)).toBe(0);
  });

  it('returns 0 when nothing was sold', () => {
    expect(calculateSoldQuantity(50, 10, 60)).toBe(0);
  });

  it('includes an explicit signed inventory adjustment', () => {
    expect(calculateSoldQuantity(10, 0, 13, 5)).toBe(2);
    expect(calculateSoldQuantity(10, 5, 8, -2)).toBe(5);
  });
});

describe('stock availability validation', () => {
  it('identifies unexplained inventory increases', () => {
    expect(validateStockAvailability(10, 0, 13)).toEqual({
      availableStock: 10,
      excessClosingStock: 3,
      isValid: false,
    });
  });

  it('accepts a closing count covered by an explicit adjustment', () => {
    expect(calculateAvailableStock(10, 0, 5)).toBe(15);
    expect(validateStockAvailability(10, 0, 13, 5)).toEqual({
      availableStock: 15,
      excessClosingStock: 0,
      isValid: true,
    });
  });

  it('rejects an adjustment that makes available stock negative', () => {
    expect(validateStockAvailability(2, 0, 0, -3).isValid).toBe(false);
  });
});

describe('stock purchase quantity validation', () => {
  it('accepts only positive whole units', () => {
    expect(isWholePositiveStockQuantity(1)).toBe(true);
    expect(isWholePositiveStockQuantity(306)).toBe(true);
    expect(isWholePositiveStockQuantity(0)).toBe(false);
    expect(isWholePositiveStockQuantity(-1)).toBe(false);
    expect(isWholePositiveStockQuantity(0.01)).toBe(false);
    expect(isWholePositiveStockQuantity(305.99)).toBe(false);
  });
});

describe('calculateClosingStockFromSold', () => {
  it('calculates ending stock from previous stock, added stock and sold quantity', () => {
    expect(calculateClosingStockFromSold(20, 50, 0)).toBe(70);
    expect(calculateClosingStockFromSold(20, 50, 7)).toBe(63);
  });

  it('does not allow ending stock to become negative', () => {
    expect(calculateClosingStockFromSold(20, 50, 80)).toBe(0);
  });

  it('includes an inventory adjustment when deriving closing stock', () => {
    expect(calculateClosingStockFromSold(10, 0, 2, 5)).toBe(13);
  });
});

describe('calculateBarIncome', () => {
  it('multiplies sold quantity by sale price', () => {
    expect(calculateBarIncome(10, 5000)).toBe(50000);
  });

  it('returns 0 when nothing was sold', () => {
    expect(calculateBarIncome(0, 5000)).toBe(0);
  });
});

describe('calculateBarCost', () => {
  it('multiplies sold quantity by cost price', () => {
    expect(calculateBarCost(10, 3000)).toBe(30000);
  });
});

describe('calculateBarProfit', () => {
  it('subtracts cost from income', () => {
    expect(calculateBarProfit(50000, 30000)).toBe(20000);
  });

  it('can return negative profit', () => {
    expect(calculateBarProfit(1000, 2000)).toBe(-1000);
  });
});

describe('calculateDirectSalesSummary', () => {
  it('calculates made-to-order revenue and cost without stock limits', () => {
    expect(calculateDirectSalesSummary(4, 25_000, 11_000)).toEqual({
      soldQuantity: 4,
      giveawayQuantity: 0,
      giveawayCost: 0,
      writeOffQuantity: 0,
      writeOffCost: 0,
      barIncome: 100_000,
      barCost: 44_000,
      barProfit: 56_000,
    });
  });
});

describe('calculateStockCountSummary', () => {
  it('returns full summary correctly', () => {
    const result = calculateStockCountSummary({
      previousStock: 100,
      addedToday: 20,
      closingStock: 80,
      salePrice: 5000,
      costPrice: 3000,
    });
    expect(result.soldQuantity).toBe(40);
    expect(result.barIncome).toBe(200000);
    expect(result.barCost).toBe(120000);
    expect(result.barProfit).toBe(80000);
  });

  it('scenario: prev=100 added=20 closing=90 → soldQty=30', () => {
    const result = calculateStockCountSummary({
      previousStock: 100,
      addedToday: 20,
      closingStock: 90,
      salePrice: 15000,
      costPrice: 7000,
    });
    expect(result.soldQuantity).toBe(30);
    expect(result.barIncome).toBe(450000);
    expect(result.barCost).toBe(210000);
    expect(result.barProfit).toBe(240000);
  });

  it('zero sale calculates correctly', () => {
    const result = calculateStockCountSummary({
      previousStock: 50,
      addedToday: 0,
      closingStock: 50,
      salePrice: 5000,
      costPrice: 2000,
    });
    expect(result.soldQuantity).toBe(0);
    expect(result.barIncome).toBe(0);
    expect(result.barCost).toBe(0);
    expect(result.barProfit).toBe(0);
  });

  it('calculates sales after an explicit positive adjustment', () => {
    expect(calculateStockCountSummary({
      previousStock: 10,
      addedToday: 0,
      adjustmentQuantity: 5,
      closingStock: 13,
      salePrice: 10_000,
      costPrice: 6_000,
    })).toEqual({
      soldQuantity: 2,
      giveawayQuantity: 0,
      giveawayCost: 0,
      writeOffQuantity: 0,
      writeOffCost: 0,
      barIncome: 20_000,
      barCost: 12_000,
      barProfit: 8_000,
    });
  });
});

describe('calculateWeightedAverageCost', () => {
  it('calculates weighted average when existing and purchased quantities are equal', () => {
    expect(calculateWeightedAverageCost({
      currentStock: 10,
      currentCostPrice: 8200,
      purchasedQuantity: 10,
      purchaseCostPrice: 7200,
    })).toBe(7700);
  });

  it('weights by quantity when purchase quantity differs from current stock', () => {
    expect(calculateWeightedAverageCost({
      currentStock: 5,
      currentCostPrice: 10000,
      purchasedQuantity: 15,
      purchaseCostPrice: 6000,
    })).toBe(7000);
  });

  it('uses purchase cost when there is no existing stock', () => {
    expect(calculateWeightedAverageCost({
      currentStock: 0,
      currentCostPrice: 8200,
      purchasedQuantity: 10,
      purchaseCostPrice: 7200,
    })).toBe(7200);
  });

  it('keeps current cost when purchased quantity is zero', () => {
    expect(calculateWeightedAverageCost({
      currentStock: 10,
      currentCostPrice: 8200,
      purchasedQuantity: 0,
      purchaseCostPrice: 7200,
    })).toBe(8200);
  });

  it('returns zero when no stock exists before or after purchase', () => {
    expect(calculateWeightedAverageCost({
      currentStock: 0,
      currentCostPrice: 8200,
      purchasedQuantity: 0,
      purchaseCostPrice: 7200,
    })).toBe(0);
  });

  it('treats negative quantities as zero', () => {
    expect(calculateWeightedAverageCost({
      currentStock: -10,
      currentCostPrice: 8200,
      purchasedQuantity: 10,
      purchaseCostPrice: 7200,
    })).toBe(7200);
  });
});

describe('calculateClosingStockDefaults', () => {
  it('splits current stock into previous stock and purchases made today', () => {
    expect(calculateClosingStockDefaults({
      currentStock: 124,
      purchasedToday: 24,
    })).toEqual({
      previousStock: 100,
      addedToday: 24,
      closingStock: 124,
    });
  });

  it('keeps added today at zero when no purchases were made today', () => {
    expect(calculateClosingStockDefaults({
      currentStock: 79,
      purchasedToday: 0,
    })).toEqual({
      previousStock: 79,
      addedToday: 0,
      closingStock: 79,
    });
  });

  it('does not allow previous stock to become negative', () => {
    expect(calculateClosingStockDefaults({
      currentStock: 10,
      purchasedToday: 24,
    })).toEqual({
      previousStock: 0,
      addedToday: 24,
      closingStock: 10,
    });
  });
});

describe('opening stock between closings', () => {
  it('uses each product’s latest closing and excludes both interval boundaries', () => {
    expect(calculateStockOpeningBalances([
      { product_id: 'a', date: '2026-09-10', closing_stock: 100 },
      { product_id: 'a', date: '2026-09-12', closing_stock: 3 },
      { product_id: 'b', date: '2026-09-14', closing_stock: 4 },
      { product_id: 'a', date: '2026-09-15', closing_stock: 999 },
    ], [
      { product_id: 'a', date: '2026-09-12', quantity: 50, cost_price: 1 },
      { product_id: 'a', date: '2026-09-13', quantity: 2, cost_price: 1 },
      { product_id: 'a', date: '2026-09-14', quantity: 4, cost_price: 1 },
      { product_id: 'a', date: '2026-09-15', quantity: 20, cost_price: 1 },
      { product_id: 'a', date: '2026-09-16', quantity: 30, cost_price: 1 },
      { product_id: 'b', date: '2026-09-14', quantity: 50, cost_price: 1 },
    ], '2026-09-15', true)).toEqual({ a: 9, b: 4 });
  });

  it('keeps current live-stock defaults before the first closing and uses earlier receipts for historical dates', () => {
    const receipts = [
      { product_id: 'new', date: '2026-09-13', quantity: 6, cost_price: 1 },
      { product_id: 'new', date: '2026-09-15', quantity: 12, cost_price: 1 },
    ];
    expect(calculateStockOpeningBalances([], receipts, '2026-09-14', true)).toEqual({});
    expect(calculateStockOpeningBalances([], receipts, '2026-09-14', false)).toEqual({ new: 6 });
  });
});

describe('low stock', () => {
  it('uses the default threshold only when none is set and keeps an explicit zero', () => {
    expect(LOW_STOCK_DEFAULT).toBe(5);
    expect(isLowStock(5, null)).toBe(true);
    expect(isLowStock(6, undefined)).toBe(false);
    expect(isLowStock(1, 0)).toBe(false);
    expect(isLowStock(0, 10)).toBe(false);
    expect(stockLevel(0, 10)).toBe('out');
    expect(stockLevel(3, 10)).toBe('low');
    expect(stockLevel(30, 10)).toBe('ok');
  });

  it('lists active tracked products that are out or low, emptiest first', () => {
    const base = { tracks_inventory: true, is_active: true, is_deleted: false };
    expect(listLowStockProducts([
      { ...base, name: 'Cola', current_stock: 3, low_stock_threshold: null },
      { ...base, name: 'Water', current_stock: '0', low_stock_threshold: '10' },
      { ...base, name: 'Chips', current_stock: 20, low_stock_threshold: 10 },
      { ...base, name: 'Snickers', current_stock: 3, low_stock_threshold: 4 },
      { ...base, name: 'Tea', current_stock: 0, low_stock_threshold: 5, tracks_inventory: false },
      { ...base, name: 'Old', current_stock: 0, low_stock_threshold: 5, is_deleted: true },
      { ...base, name: 'Paused', current_stock: 1, low_stock_threshold: 5, is_active: false },
      { name: 'Legacy', current_stock: 2, low_stock_threshold: 0 },
    ])).toEqual([
      { name: 'Water', currentStock: 0, threshold: 10, level: 'out' },
      { name: 'Cola', currentStock: 3, threshold: 5, level: 'low' },
      { name: 'Snickers', currentStock: 3, threshold: 4, level: 'low' },
    ]);
  });
});

describe('summarizeStockRows', () => {
  it('totals tracked and made-to-order rows with the canonical formulas', () => {
    expect(summarizeStockRows([
      {
        tracksInventory: true,
        previousStock: 10,
        addedToday: 5,
        adjustmentQuantity: -1,
        closingStock: 4,
        soldQuantity: 999,
        salePrice: 100,
        costPrice: 60,
        purchaseCost: 300,
      },
      {
        tracksInventory: false,
        previousStock: 7,
        addedToday: 7,
        closingStock: 7,
        soldQuantity: 3,
        salePrice: 50,
        costPrice: 20,
        purchaseCost: 1_000,
      },
    ])).toEqual({
      sold: 13,
      giveaways: 0,
      giveawayCost: 0,
      writeOffCost: 0,
      chargeCredit: 0,
      income: 1_150,
      profit: 490,
      stockValue: 240,
      previous: 10,
      added: 5,
      purchaseCost: 300,
    });
  });

  it('returns zero totals for no rows', () => {
    expect(summarizeStockRows([])).toEqual({
      sold: 0, giveaways: 0, giveawayCost: 0, writeOffCost: 0, chargeCredit: 0, income: 0, profit: 0, stockValue: 0, previous: 0, added: 0, purchaseCost: 0,
    });
  });

  it('takes each row\'s saved charge credit off its cost, capped at its write-off cost, as bar profit is saved (228)', () => {
    // 3 units written off as a shortage at 60: a write-off cost of 180.
    const row = {
      tracksInventory: true, previousStock: 10, addedToday: 0, adjustmentQuantity: -3, adjustmentReason: 'shortage',
      closingStock: 4, soldQuantity: 0, salePrice: 100, costPrice: 60,
    };
    const gross = summarizeStockRow(row);
    expect(gross).toMatchObject({ soldQuantity: 3, writeOffCost: 180, barCost: 360, barProfit: -60, chargeCredit: 0 });
    // A partial credit comes off the cost and onto the profit.
    expect(summarizeStockRow({ ...row, chargeCredit: 100 })).toMatchObject({ barCost: 260, barProfit: 40, chargeCredit: 100, writeOffCost: 180 });
    // Never more than the write-off cost, even if an unsaved edit lowered the write-off.
    expect(summarizeStockRow({ ...row, adjustmentQuantity: -1, closingStock: 6, chargeCredit: 150 })).toMatchObject({ writeOffCost: 60, chargeCredit: 60 });
    expect(summarizeStockRow({ ...row, chargeCredit: -5 }).chargeCredit).toBe(0);
    const totals = summarizeStockRows([{ ...row, chargeCredit: 100 }, row]);
    expect(totals).toMatchObject({ writeOffCost: 360, chargeCredit: 100, profit: -20 });
  });
});

describe('promo giveaways', () => {
  it('removes given-away units from sold quantity and charges their cost without income', () => {
    expect(calculateSoldQuantity(10, 2, 4, 0, 3)).toBe(5);
    expect(calculateClosingStockFromSold(10, 2, 5, 0, 3)).toBe(4);
    expect(validateStockAvailability(10, 0, 8, 0, 3)).toEqual({ availableStock: 10, excessClosingStock: 1, isValid: false });
    expect(calculateStockCountSummary({
      previousStock: 10, addedToday: 2, giveawayQuantity: 3, closingStock: 4, salePrice: 15_000, costPrice: 9_000,
    })).toEqual({
      soldQuantity: 5,
      giveawayQuantity: 3,
      giveawayCost: 27_000,
      writeOffQuantity: 0,
      writeOffCost: 0,
      barIncome: 75_000,
      barCost: 72_000,
      barProfit: 3_000,
    });
    expect(calculateDirectSalesSummary(4, 5_000, 1_000, 2)).toMatchObject({ barIncome: 20_000, barCost: 6_000, giveawayCost: 2_000 });
    // Negative or fractional giveaways never add stock back.
    expect(calculateSoldQuantity(10, 0, 4, 0, -2)).toBe(6);
    expect(calculateSoldQuantity(10, 0, 4, 0, 1.9)).toBe(5);
  });

  it('carries giveaways through totals', () => {
    expect(summarizeStockRows([
      { tracksInventory: true, previousStock: 10, addedToday: 0, giveawayQuantity: 2, closingStock: 6, soldQuantity: 0, salePrice: 100, costPrice: 40 },
    ])).toMatchObject({ sold: 2, giveaways: 2, giveawayCost: 80, income: 200, profit: 40 });
  });
});

describe('stock helpers with missing values', () => {
  it('reads a missing, fractional or negative giveaway as whole non-negative units', () => {
    expect(normalizeGiveawayQuantity(undefined)).toBe(0);
    expect(normalizeGiveawayQuantity(Number.NaN)).toBe(0);
    expect(normalizeGiveawayQuantity(-3)).toBe(0);
    expect(normalizeGiveawayQuantity(2.9)).toBe(2);
  });

  it('lists a product with no recorded stock as out of stock', () => {
    expect(listLowStockProducts([
      { name: 'New', current_stock: null, low_stock_threshold: null },
      { name: 'Broken', current_stock: 'abc', low_stock_threshold: 3 },
    ])).toEqual([
      { name: 'Broken', currentStock: 0, threshold: 3, level: 'out' },
      { name: 'New', currentStock: 0, threshold: 5, level: 'out' },
    ]);
  });
});

describe('sumStockUnitsLeft', () => {
  it('adds the closing counts of tracked rows and leaves made-to-order rows out', () => {
    expect(sumStockUnitsLeft([
      { tracksInventory: true, closingStock: 4 },
      { tracksInventory: true, closingStock: 0 },
      { tracksInventory: false, closingStock: 7 },
      { tracksInventory: true, closingStock: 62 },
    ])).toBe(66);
  });

  it('is 0 for no rows', () => {
    expect(sumStockUnitsLeft([])).toBe(0);
  });
});

describe('unitCostOfTotal (263)', () => {
  it('is exact where the division ends', () => {
    expect(unitCostOfTotal(12_500, 1_000)).toBe(12.5);
    expect(unitCostOfTotal(60_000, 5_000)).toBe(12);
    expect(unitCostOfTotal(1, 8)).toBe(0.125);
  });

  it('never gives more than was paid, nor a hundredth of a sum less, and always the same number', () => {
    for (const [paid, quantity] of [[12_500, 3_000], [10_000, 7], [85_000, 999_999], [9_999_999_999, 999_999], [100, 3], [9_999_999_999, 7]]) {
      const cost = unitCostOfTotal(paid, quantity);
      // In exact decimals, as the database multiplies them.
      const [whole, fraction = ''] = cost.toString().split('.');
      const spent = BigInt(whole + fraction.padEnd(10, '0')) * BigInt(quantity);
      const total = BigInt(paid) * BigInt(10) ** BigInt(10);
      expect(spent <= total).toBe(true);
      expect(total - spent < BigInt(10) ** BigInt(8)).toBe(true);
      expect(unitCostOfTotal(paid, quantity)).toBe(cost);
    }
  });

  it('is 0 until both are entered', () => {
    expect(unitCostOfTotal(0, 5)).toBe(0);
    expect(unitCostOfTotal(5, 0)).toBe(0);
  });
});

describe('ingredientOpeningBeforeCounts (263)', () => {
  const purchases = [{ date: '2026-12-28', quantity: 10 }, { date: '2026-12-30', quantity: 7 }];
  it('works back from the first later count, or from live stock, and leaves an earlier count to say', () => {
    const at = (firstCount?: { date: string; previous_stock: number }) => ingredientOpeningBeforeCounts({ date: '2026-12-27', currentStock: 117, firstCount, purchases });
    expect(at({ date: '2026-12-29', previous_stock: 110 })).toBe(100);
    expect(at()).toBe(100);
    expect(at({ date: '2026-12-26', previous_stock: 5 })).toBeNull();
    expect(at({ date: '2026-12-29', previous_stock: 3 })).toBe(0);
  });
});
