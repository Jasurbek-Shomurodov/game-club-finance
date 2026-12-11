import { describe, expect, it } from 'vitest';
import type { SalaryEntry } from './salaries';
import {
  allocateRepaymentsFifo,
  allocateShortageChargeUnits,
  chargeableUnits,
  isValidShortageShares,
  outstandingDebtSplit,
  recoveredByCharge,
  shortageChargeStatus,
  shortageChargeTotal,
  shortageChargePartsTotals,
  shortageChargeTotals,
  shortageChargeUnitPrice,
  splitShares,
  stockShortageUnits,
  unassignedShortageAmount,
  unitsFoundLater,
} from './shortageCharges';

describe('stockShortageUnits', () => {
  it('counts only a negative adjustment whose reason is a shortage', () => {
    expect(stockShortageUnits(-12, 'shortage')).toBe(12);
    expect(stockShortageUnits('-3', 'shortage: found at the big count')).toBe(3);
    expect(stockShortageUnits(-3, '  shortage  ')).toBe(3);
    expect(stockShortageUnits(-3, 'expired')).toBe(0);
    expect(stockShortageUnits(4, 'correction')).toBe(0);
    expect(stockShortageUnits(-3, 'shortages')).toBe(0);
    expect(stockShortageUnits(-3, 'broken bottle')).toBe(0);
    expect(stockShortageUnits(-3, null)).toBe(0);
    expect(stockShortageUnits(0, 'shortage')).toBe(0);
    expect(stockShortageUnits(undefined, 'shortage')).toBe(0);
  });
});

describe('chargeable units and status', () => {
  it('leaves what live charges have not taken, never below zero', () => {
    expect(chargeableUnits(10, 0)).toBe(10);
    expect(chargeableUnits(10, 3.333)).toBe(6.667);
    expect(chargeableUnits(10, 10)).toBe(0);
    expect(chargeableUnits(10, 12)).toBe(0);
  });

  it('reads not charged, partly charged or charged, and nothing for a row that is not a shortage', () => {
    expect(shortageChargeStatus(10, 0)).toBe('not_charged');
    expect(shortageChargeStatus(10, 4)).toBe('partly_charged');
    expect(shortageChargeStatus(10, 10)).toBe('charged');
    // Split between three people: thousandths add back up to the whole.
    expect(shortageChargeStatus(1, 0.333 + 0.333 + 0.334)).toBe('charged');
    // More shortage units recorded after the charge.
    expect(shortageChargeStatus(14, 10)).toBe('partly_charged');
    expect(shortageChargeStatus(0, 0)).toBeNull();
  });
});

describe('charge amount', () => {
  const lines = [
    { units: 3, salePrice: 12000, costPrice: 7500.5 },
    { units: 2, salePrice: 8000, costPrice: 4000 },
  ];

  it('prices units at the saved sale price by default or the cost price, rounded to whole UZS', () => {
    expect(shortageChargeUnitPrice(lines[0], 'sale')).toBe(12000);
    expect(shortageChargeUnitPrice(lines[0], 'cost')).toBe(7500.5);
    expect(shortageChargeTotal(lines, 'sale')).toBe(52000);
    // 3 x 7 500.5 + 2 x 4 000 = 30 501.5, rounded.
    expect(shortageChargeTotal(lines, 'cost')).toBe(30502);
    expect(shortageChargeTotal([{ units: 1.5, salePrice: 1001, costPrice: 0 }], 'sale')).toBe(1502);
    expect(shortageChargeTotal([], 'sale')).toBe(0);
  });
});

describe('splitShares', () => {
  it('splits equally in whole UZS, the first person taking the remainder', () => {
    expect(splitShares(1_250_000, 1)).toEqual([1_250_000]);
    expect(splitShares(100_001, 3)).toEqual([33_335, 33_333, 33_333]);
    expect(splitShares(10, 4)).toEqual([4, 2, 2, 2]);
    expect(splitShares(1000.6, 2)).toEqual([501, 500]);
    expect(splitShares(100, 0)).toEqual([]);
    for (const [total, count] of [[10_351_345, 3], [7, 7], [1, 2]]) {
      expect(splitShares(total, count).reduce((sum, share) => sum + share, 0)).toBe(total);
    }
  });

  it('leaves what no share covers to the club, and accepts shares only up to the total', () => {
    expect(unassignedShortageAmount(52000, [30000, 12000])).toBe(10000);
    expect(unassignedShortageAmount(52000, splitShares(52000, 3))).toBe(0);
    expect(isValidShortageShares(52000, [30000, 12000])).toBe(true);
    expect(isValidShortageShares(52000, [52000])).toBe(true);
    expect(isValidShortageShares(52000, [40000, 12001])).toBe(false);
    expect(isValidShortageShares(52000, [0])).toBe(false);
    expect(isValidShortageShares(52000, [100.5])).toBe(false);
    expect(isValidShortageShares(52000, [])).toBe(false);
    expect(isValidShortageShares(0, [1])).toBe(false);
  });

  it('splits each line\'s units by share as the database does, the largest share taking the rounding', () => {
    expect(allocateShortageChargeUnits([6, 3], [20000, 10000])).toEqual([[4, 2], [2, 1]]);
    expect(allocateShortageChargeUnits([1], [1, 1, 1])).toEqual([[0.333], [0.333], [0.334]]);
    expect(allocateShortageChargeUnits([10], [500])).toEqual([[10]]);
  });

  it('refuses a share too small to cover a thousandth of a unit (shortage_share_too_small)', () => {
    // 1 unit, 1 000 000 and 1: the small share's part rounds to nothing.
    expect(allocateShortageChargeUnits([1], [1_000_000, 1])).toBeNull();
    // Equal shares rounded up leave the last one nothing, or less than nothing.
    expect(allocateShortageChargeUnits([0.001], [1, 1])).toBeNull();
    expect(allocateShortageChargeUnits([0.002], [1, 1, 1, 1])).toBeNull();
    expect(allocateShortageChargeUnits([1], [])).toBeNull();
    expect(isValidShortageShares(12000, [11999, 1], [1])).toBe(false);
    expect(isValidShortageShares(12000, [6000, 6000], [1])).toBe(true);
  });
});

describe('recovered, oldest debt first', () => {
  it('pays the oldest debt first, then the next, by date and then when it was recorded', () => {
    const debts = [
      { id: 'late', date: '2026-12-08', createdAt: '2026-12-08T10:00:00Z', amount: 500 },
      { id: 'second', date: '2026-12-01', createdAt: '2026-12-01T12:00:00Z', amount: 300 },
      { id: 'first', date: '2026-12-01', createdAt: '2026-12-01T09:00:00Z', amount: 200 },
    ];
    expect(allocateRepaymentsFifo(debts, 350)).toEqual({ first: 200, second: 150, late: 0 });
    expect(allocateRepaymentsFifo(debts, 5000)).toEqual({ first: 200, second: 300, late: 500 });
    expect(allocateRepaymentsFifo(debts, 0)).toEqual({ first: 0, second: 0, late: 0 });
  });

  const entry = (id: string, kind: SalaryEntry['kind'], amount: number, date: string, extra: Partial<SalaryEntry> = {}): SalaryEntry => ({
    id, employee_id: 'one', date, kind, amount, comment: '', payment_method: null, payment_source: null, created_at: `${date}T10:00:00Z`, ...extra,
  });

  it('gives each live charge its share of the employee\'s live repayments after older loans', () => {
    const entries = [
      entry('loan', 'payment', 1000, '2026-12-01', { is_loan: true, payment_method: 'cash', payment_source: 'bar' }),
      entry('charge-a', 'shortage_charge', 2000, '2026-12-03'),
      entry('charge-b', 'shortage_charge', 1500, '2026-12-08'),
      entry('reversed', 'shortage_charge', 900, '2026-12-02', { deleted_at: '2026-12-04T00:00:00Z' }),
      entry('repay-1', 'loan_repayment', 1500, '2026-12-05', { loan_repaid_from: 'salary' }),
      entry('repay-2', 'loan_repayment', 1000, '2026-12-09', { loan_repaid_from: 'owner' }),
      entry('payment', 'payment', 700, '2026-12-09', { payment_method: 'cash', payment_source: 'game_club' }),
      entry('other', 'shortage_charge', 400, '2026-12-03', { employee_id: 'two' }),
    ];
    // 2 500 repaid: the loan 1 000, then charge-a 1 500 of 2 000; charge-b nothing yet.
    expect(recoveredByCharge(entries, '2026-12-31')).toEqual({ 'charge-a': 1500, 'charge-b': 0, other: 0 });
    // Through the 5th only the first repayment counts, and charge-b is not yet there.
    expect(recoveredByCharge(entries, '2026-12-05')).toEqual({ 'charge-a': 500, other: 0 });
  });

  it('splits what is still owed into loans and shortages, repayments taking the oldest debt first', () => {
    const entries = [
      entry('loan', 'payment', 1000, '2026-12-01', { is_loan: true, payment_method: 'cash', payment_source: 'bar' }),
      entry('charge-a', 'shortage_charge', 2000, '2026-12-03'),
      entry('repay-1', 'loan_repayment', 1500, '2026-12-05', { loan_repaid_from: 'salary' }),
      entry('salary', 'payment', 700, '2026-12-05', { payment_method: 'cash', payment_source: 'game_club' }),
      entry('only-charge', 'shortage_charge', 400, '2026-12-03', { employee_id: 'two' }),
      entry('only-loan', 'payment', 300, '2026-12-03', { employee_id: 'three', is_loan: true, payment_method: 'cash', payment_source: 'bar' }),
      entry('paid-off', 'shortage_charge', 100, '2026-12-03', { employee_id: 'four' }),
      entry('paid-off-repay', 'loan_repayment', 100, '2026-12-04', { employee_id: 'four', loan_repaid_from: 'owner' }),
    ];
    // The loan was paid first; 500 of the charge came back, 1 500 of it is still owed.
    expect(outstandingDebtSplit(entries, '2026-12-31')).toEqual({
      one: { loans: 0, shortages: 1500 },
      two: { loans: 0, shortages: 400 },
      three: { loans: 300, shortages: 0 },
      four: { loans: 0, shortages: 0 },
    });
    // Before the repayment and the charge: only the loan.
    expect(outstandingDebtSplit(entries, '2026-12-02')).toEqual({ one: { loans: 1000, shortages: 0 } });
  });
});

describe('the ledger\'s charged and recovered figure', () => {
  it('shares each charge\'s recovered money over its rows like its amount', () => {
    const parts = [
      // Half of a 10 000 charge sits on this period's rows; 4 000 of it came back.
      { salaryEntryId: 'a', amount: 5000, chargeAmount: 10000 },
      { salaryEntryId: 'b', amount: 3000, chargeAmount: 3000 },
      { salaryEntryId: 'c', amount: 0, chargeAmount: 0 },
    ];
    expect(shortageChargePartsTotals(parts, { a: 4000, b: 5000 })).toEqual({ charged: 8000, recovered: 5000 });
    expect(shortageChargePartsTotals([], {})).toEqual({ charged: 0, recovered: 0 });
  });
});

describe('unitsFoundLater', () => {
  it('lists later corrections of the same product, oldest first', () => {
    const entries = [
      { date: '2026-12-08', productId: 'cola', sign: -1 as const, quantity: 10 },
      { date: '2026-12-12', productId: 'cola', sign: 1 as const, quantity: 2 },
      { date: '2026-12-10', productId: 'cola', sign: 1 as const, quantity: 1 },
      { date: '2026-12-07', productId: 'cola', sign: 1 as const, quantity: 5 },
      { date: '2026-12-10', productId: 'tea', sign: 1 as const, quantity: 4 },
      { date: '2026-12-08', productId: 'cola', sign: 1 as const, quantity: 3 },
    ];
    expect(unitsFoundLater(entries, { date: '2026-12-08', productId: 'cola' })).toEqual([
      { date: '2026-12-10', quantity: 1 },
      { date: '2026-12-12', quantity: 2 },
    ]);
  });
});

describe('shortageChargeTotals', () => {
  it('reads charged, recovered and still lost, never below zero', () => {
    expect(shortageChargeTotals({ shortageCost: 10_000, charges: [{ amount: 8000, recovered: 3000 }, { amount: 4000, recovered: 0 }] }))
      .toEqual({ charged: 12000, recovered: 3000, stillLost: 7000 });
    // Charged at sale price, recovered above the cost: nothing is lost.
    expect(shortageChargeTotals({ shortageCost: 5000, charges: [{ amount: 8000, recovered: 8000 }] }))
      .toEqual({ charged: 8000, recovered: 8000, stillLost: 0 });
    expect(shortageChargeTotals({ shortageCost: 5000, charges: [] })).toEqual({ charged: 0, recovered: 0, stillLost: 5000 });
  });
});
