import { describe, expect, it } from 'vitest';
import type { SalaryEntry } from './salaries';
import {
  allocateRepaymentsFifo,
  allocateShortageChargeUnits,
  chargeableUnits,
  isValidShortageShares,
  monthShortageChargeTotals,
  outstandingDebtSplit,
  recoveredByCharge,
  shortageChargeStatus,
  shortageChargeTotal,
  shortageChargePartsTotals,
  shortageChargeTotals,
  shortageChargeUnitPrice,
  shortageChargesOfDay,
  shortageRepaidByRepayment,
  shortageSalaryRows,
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

describe('monthShortageChargeTotals', () => {
  it('reads the month\'s charged money, its recovered share and what is still lost at cost', () => {
    // e1: 18 000 charged, half on this month's rows, 9 000 of it repaid; e2: 4 000, nothing back.
    const parts = [
      { salaryEntryId: 'e1', amount: 9_000, chargeAmount: 18_000 },
      { salaryEntryId: 'e2', amount: 4_000, chargeAmount: 4_000 },
    ];
    expect(monthShortageChargeTotals(20_000, parts, { e1: 9_000 })).toEqual({ charged: 13_000, recovered: 4_500, stillLost: 15_500 });
    // Charged at sale price and repaid in full: what came back can pass the cost; nothing is lost.
    expect(monthShortageChargeTotals(3_000, parts.slice(1), { e2: 4_000 })).toEqual({ charged: 4_000, recovered: 4_000, stillLost: 0 });
    expect(monthShortageChargeTotals(7_000, [], {})).toEqual({ charged: 0, recovered: 0, stillLost: 7_000 });
  });
});

describe('shortageChargesOfDay', () => {
  const lines = [
    { chargeId: 'c1', stockDate: '2026-12-08', amount: 60_000 },
    { chargeId: 'c1', stockDate: '2026-12-09', amount: 40_000 },
    { chargeId: 'c2', stockDate: '2026-12-08', amount: 30_000 },
    { chargeId: 'c3', stockDate: '2026-12-09', amount: 10_000 },
  ];
  const charges = [
    { id: 'c1', employeeName: 'Bobur', amount: 100_000 },
    { id: 'c2', employeeName: 'Izzat', amount: 150_001 },
    { id: 'c3', employeeName: 'Aziz', amount: 10_000 },
  ];

  it('sums each charge\'s part on the day, spread by value, with the names largest part first', () => {
    // Bobur: 60 % of 100 000 on the 8th; Izzat: all 150 001.
    expect(shortageChargesOfDay('2026-12-08', charges, lines)).toEqual({ amount: 210_001, names: ['Izzat', 'Bobur'] });
    expect(shortageChargesOfDay('2026-12-09', charges, lines)).toEqual({ amount: 50_000, names: ['Bobur', 'Aziz'] });
  });

  it('is null when no live charge covers that day, and names a person once', () => {
    expect(shortageChargesOfDay('2026-12-10', charges, lines)).toBeNull();
    expect(shortageChargesOfDay('2026-12-08', [], lines)).toBeNull();
    const twice = [{ id: 'c1', employeeName: 'Bobur', amount: 1_000 }, { id: 'c2', employeeName: 'Bobur', amount: 500 }];
    expect(shortageChargesOfDay('2026-12-08', twice, lines)).toEqual({ amount: 1_100, names: ['Bobur'] });
  });

  it('counts a charge on lines worth nothing as nothing, but still names the person', () => {
    expect(shortageChargesOfDay('2026-12-08', [{ id: 'z', employeeName: ' ', amount: 5_000 }], [{ chargeId: 'z', stockDate: '2026-12-08', amount: 0 }]))
      .toEqual({ amount: 0, names: ['—'] });
  });
});

describe('shortages repaid from salary', () => {
  const entry = (id: string, kind: SalaryEntry['kind'], amount: number, date: string, extra: Partial<SalaryEntry> = {}): SalaryEntry => ({
    id, employee_id: 'one', date, kind, amount, comment: '', payment_method: null, payment_source: null, created_at: `${date}T10:00:00Z`, ...extra,
  });
  const salaryRepayment = (id: string, amount: number, date: string, extra: Partial<SalaryEntry> = {}) =>
    entry(id, 'loan_repayment', amount, date, { loan_repaid_from: 'salary', ...extra });

  const entries = [
    entry('loan', 'payment', 1000, '2026-12-01', { is_loan: true, payment_method: 'cash', payment_source: 'game_club' }),
    entry('charge-a', 'shortage_charge', 2000, '2026-12-03'),
    entry('charge-b', 'shortage_charge', 1500, '2026-12-08'),
    entry('reversed', 'shortage_charge', 900, '2026-12-02', { deleted_at: '2026-12-04T00:00:00Z' }),
    // 1 200: the loan's 1 000, then 200 of charge-a.
    salaryRepayment('repay-1', 1200, '2026-12-05'),
    // 1 000 to the owner: 1 000 of charge-a, not a salary expense.
    entry('repay-2', 'loan_repayment', 1000, '2026-12-06', { loan_repaid_from: 'owner' }),
    // 1 500: the last 800 of charge-a, then 700 of charge-b.
    salaryRepayment('repay-3', 1500, '2026-12-10'),
    salaryRepayment('deleted', 900, '2026-12-11', { deleted_at: '2026-12-12T00:00:00Z' }),
    entry('pay-bar', 'payment', 3000, '2026-12-07', { payment_method: 'cash', payment_source: 'bar' }),
    entry('loan-bar', 'payment', 500, '2026-12-09', { is_loan: true, payment_method: 'cash', payment_source: 'game_club' }),
    // Employee two: paid by the bar, repays a charge from salary.
    entry('two-pay', 'payment', 800, '2026-12-01', { employee_id: 'two', payment_method: 'cash', payment_source: 'bar' }),
    entry('two-charge', 'shortage_charge', 400, '2026-12-02', { employee_id: 'two' }),
    salaryRepayment('two-repay', 300, '2026-12-04', { employee_id: 'two' }),
  ];

  it('gives each repayment from salary the part that paid back shortage charges, oldest debt first', () => {
    expect(shortageRepaidByRepayment(entries, '2026-12-31')).toEqual({ 'repay-1': 200, 'repay-3': 1500, 'two-repay': 300 });
    // Through the 5th only the first repayment exists.
    expect(shortageRepaidByRepayment(entries, '2026-12-05')).toEqual({ 'repay-1': 200, 'two-repay': 300 });
  });

  it('adds up, with the owner repayments\' parts, to what recoveredByCharge says came back', () => {
    const recovered = Object.values(recoveredByCharge(entries, '2026-12-31')).reduce((sum, amount) => sum + amount, 0);
    const fromSalary = Object.values(shortageRepaidByRepayment(entries, '2026-12-31')).reduce((sum, amount) => sum + amount, 0);
    // The owner repayment paid back 1 000 of charge-a.
    expect(fromSalary + 1000).toBe(recovered);
    // Repaid only from salary, the parts are recoveredByCharge exactly.
    const salaryOnly = entries.map((row) => (row.id === 'repay-2' ? { ...row, loan_repaid_from: 'salary' as const } : row));
    const parts = shortageRepaidByRepayment(salaryOnly, '2026-12-31');
    expect(parts['repay-2']).toBe(1000);
    expect(Object.values(parts).reduce((sum, amount) => sum + amount, 0))
      .toBe(Object.values(recoveredByCharge(salaryOnly, '2026-12-31')).reduce((sum, amount) => sum + amount, 0));
  });

  it('gives a repayment that paid only loans no part', () => {
    const onlyLoan = [
      entry('loan', 'payment', 1000, '2026-12-01', { is_loan: true, payment_method: 'cash', payment_source: 'bar' }),
      entry('charge', 'shortage_charge', 500, '2026-12-02'),
      salaryRepayment('repay', 600, '2026-12-03'),
    ];
    expect(shortageRepaidByRepayment(onlyLoan, '2026-12-31')).toEqual({ repay: 0 });
    expect(shortageSalaryRows(onlyLoan, '2026-12-01', '2026-12-31')).toEqual([]);
  });

  it('puts each part on the side of the employee\'s latest salary payment, else the Game Club', () => {
    expect(shortageSalaryRows(entries, '2026-12-01', '2026-12-31')).toEqual([
      { date: '2026-12-04', amount: 300, payment_source: 'bar' },
      // No salary payment before the 5th (the loan is not one): the Game Club.
      { date: '2026-12-05', amount: 200, payment_source: 'game_club' },
      // The bar paid on the 7th; the loan of the 9th is not a salary payment.
      { date: '2026-12-10', amount: 1500, payment_source: 'bar' },
    ]);
  });

  it('keeps only the period\'s repayments, matched over every debt through its end', () => {
    expect(shortageSalaryRows(entries, '2026-12-05', '2026-12-09')).toEqual([{ date: '2026-12-05', amount: 200, payment_source: 'game_club' }]);
    expect(shortageSalaryRows(entries, '2026-12-11', '2026-12-31')).toEqual([]);
    expect(shortageSalaryRows([], '2026-12-01', '2026-12-31')).toEqual([]);
  });

  it('dates a repayment made before the charge it pays on the charge, split over the months it covers', () => {
    // The database caps only what is owed in total, so 300 000 repaid on 31 Dec may pay a charge dated 3 Jan.
    const early = [
      entry('loan', 'payment', 100_000, '2026-12-01', { is_loan: true, payment_method: 'cash', payment_source: 'game_club' }),
      entry('pay', 'payment', 50_000, '2026-12-10', { payment_method: 'cash', payment_source: 'bar' }),
      salaryRepayment('repay', 300_000, '2026-12-31'),
      entry('charge-jan', 'shortage_charge', 150_000, '2027-01-03'),
      entry('charge-feb', 'shortage_charge', 50_000, '2027-02-02'),
    ];
    // December: only the loan exists yet, so nothing of the repayment is a shortage there.
    expect(shortageSalaryRows(early, '2026-12-01', '2026-12-31')).toEqual([]);
    expect(shortageRepaidByRepayment(early, '2026-12-31')).toEqual({ repay: 0 });
    // January and February each get the piece of their own charge, on the charge's day, as their bar cost gets its credit.
    expect(shortageSalaryRows(early, '2027-01-01', '2027-01-31')).toEqual([{ date: '2027-01-03', amount: 150_000, payment_source: 'bar' }]);
    expect(shortageSalaryRows(early, '2027-02-01', '2027-02-28')).toEqual([{ date: '2027-02-02', amount: 50_000, payment_source: 'bar' }]);
    expect(shortageRepaidByRepayment(early, '2027-01-31')).toEqual({ repay: 150_000 });
    expect(shortageRepaidByRepayment(early, '2027-02-28')).toEqual({ repay: 200_000 });
    // Read over the whole span the pieces add up to what the charges recovered.
    expect(shortageSalaryRows(early, '2026-12-01', '2027-02-28').reduce((sum, row) => sum + row.amount, 0))
      .toBe(Object.values(recoveredByCharge(early, '2027-02-28')).reduce((sum, amount) => sum + amount, 0));
  });
});
