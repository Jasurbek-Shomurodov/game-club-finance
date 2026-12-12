import { describe, it, expect } from 'vitest';
import {
  calculateRemainingDebt, canManageDebts, classifyDebtPaymentInsertError, debtAgeDays, isOverdueDebtAge, debtPersonKey, debtsWithInvalidBalance, getDebtStatus,
  latestPaymentDateByDebt, openDebtsByPerson, isNewDebtor, sortOpenDebts, suggestDebtors, summarizeDebts,
} from './debt';

describe('calculateRemainingDebt', () => {
  it('returns difference between amount and paid', () => {
    expect(calculateRemainingDebt(100000, 30000)).toBe(70000);
  });

  it('returns 0 when fully paid', () => {
    expect(calculateRemainingDebt(100000, 100000)).toBe(0);
  });

  it('returns 0 when overpaid (clamps to 0)', () => {
    expect(calculateRemainingDebt(100000, 120000)).toBe(0);
  });

  it('new debt has remaining equal to full amount', () => {
    expect(calculateRemainingDebt(500000, 0)).toBe(500000);
  });

  it('partial payment reduces remaining correctly', () => {
    expect(calculateRemainingDebt(500000, 200000)).toBe(300000);
  });

  it('remaining cannot go below zero (overpayment clamps)', () => {
    expect(calculateRemainingDebt(500000, 600000)).toBe(0);
  });
});

describe('getDebtStatus', () => {
  it('returns unpaid when nothing paid', () => {
    expect(getDebtStatus(100000, 0)).toBe('unpaid');
  });

  it('returns partial when partially paid', () => {
    expect(getDebtStatus(100000, 50000)).toBe('partial');
  });

  it('returns paid when fully paid', () => {
    expect(getDebtStatus(100000, 100000)).toBe('paid');
  });

  it('returns paid when overpaid', () => {
    expect(getDebtStatus(100000, 120000)).toBe('paid');
  });
});

describe('canManageDebts', () => {
  it('allows owners and admins to change the debt ledger', () => {
    expect(canManageDebts('owner')).toBe(true);
    expect(canManageDebts('admin')).toBe(true);
  });

  it('keeps viewers and unknown roles read-only', () => {
    expect(canManageDebts('viewer')).toBe(false);
    expect(canManageDebts(null)).toBe(false);
  });
});

describe('classifyDebtPaymentInsertError', () => {
  it('recognizes an overpayment rejected by the database', () => {
    expect(classifyDebtPaymentInsertError({ code: '23514', message: 'Payment (500) exceeds remaining debt (100)' }))
      .toBe('exceeds_remaining');
    expect(classifyDebtPaymentInsertError({
      code: '23514',
      message: 'new row for relation "new_debts" violates check constraint "new_debts_paid_amount_valid"',
    })).toBe('exceeds_remaining');
  });

  it('separates date violations from overpayments', () => {
    expect(classifyDebtPaymentInsertError({ code: '23514', message: 'Debt payment date cannot be earlier than the debt date' }))
      .toBe('before_debt_date');
    expect(classifyDebtPaymentInsertError({ code: '22007', message: 'Debt payments cannot use a future business date' }))
      .toBe('future_date');
  });

  it('treats anything else as a generic failure', () => {
    expect(classifyDebtPaymentInsertError({ code: '23514', message: 'some other check' })).toBe('other');
    expect(classifyDebtPaymentInsertError({ code: '42501', message: 'permission denied' })).toBe('other');
    expect(classifyDebtPaymentInsertError(null)).toBe('other');
  });
});

describe('latestPaymentDateByDebt', () => {
  it('keeps the latest payment date per debt regardless of order', () => {
    expect(latestPaymentDateByDebt([
      { debt_id: 'a', date: '2026-07-20' },
      { debt_id: 'b', date: '2026-07-05' },
      { debt_id: 'a', date: '2026-08-02' },
      { debt_id: 'a', date: '2026-07-25' },
    ])).toEqual({ a: '2026-08-02', b: '2026-07-05' });
  });

  it('returns an empty map without payments', () => {
    expect(latestPaymentDateByDebt([])).toEqual({});
  });
});

describe('debtAgeDays', () => {
  it('counts whole days to the business date, across months and years', () => {
    expect(debtAgeDays('2026-11-17', '2026-11-17')).toBe(0);
    expect(debtAgeDays('2026-11-16', '2026-11-17')).toBe(1);
    expect(debtAgeDays('2026-10-17', '2026-11-17')).toBe(31);
    expect(debtAgeDays('2025-12-31', '2026-01-01')).toBe(1);
    expect(debtAgeDays('2024-02-28', '2024-03-01')).toBe(2);
  });

  it('is never negative or NaN', () => {
    expect(debtAgeDays('2026-11-20', '2026-11-17')).toBe(0);
    expect(debtAgeDays('', '2026-11-17')).toBe(0);
  });
});

describe('isOverdueDebtAge', () => {
  it('flags a debt only once it is over 30 days old, as the "over 30 days" count says', () => {
    expect(isOverdueDebtAge(29)).toBe(false);
    expect(isOverdueDebtAge(30)).toBe(false);
    expect(isOverdueDebtAge(31)).toBe(true);
    expect(isOverdueDebtAge(debtAgeDays('2026-11-12', '2026-12-12'))).toBe(false);
    expect(isOverdueDebtAge(debtAgeDays('2026-11-11', '2026-12-12'))).toBe(true);
  });
});

describe('sortOpenDebts', () => {
  const debts = [
    { id: 'a', date: '2026-11-10', amount: 100, paid_amount: 0 },
    { id: 'b', date: '2026-11-05', amount: 500, paid_amount: 450 },
    { id: 'c', date: '2026-10-01', amount: 300, paid_amount: 0 },
    { id: 'd', date: '2026-11-05', amount: 100, paid_amount: 0 },
  ];
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id).join('');

  it('keeps the read order for newest and never changes the input', () => {
    const sorted = sortOpenDebts(debts, 'newest');
    expect(ids(sorted)).toBe('abcd');
    expect(sorted).not.toBe(debts);
  });

  it('puts the largest remaining balance first, not the largest original amount', () => {
    expect(ids(sortOpenDebts(debts, 'largest'))).toBe('cadb');
  });

  it('puts the oldest first and keeps the read order within a date', () => {
    expect(ids(sortOpenDebts(debts, 'oldest'))).toBe('cbda');
    expect(ids(debts)).toBe('abcd');
  });
});

describe('openDebtsByPerson', () => {
  it('adds up a person under every spelling and leaves settled debts out', () => {
    const totals = openDebtsByPerson([
      { id: 1, person_name: 'Ali  Valiyev', date: '2026-11-01', amount: 100, paid_amount: 20 },
      { id: 2, person_name: ' ali valiyev ', date: '2026-11-02', amount: '50', paid_amount: '0' },
      { id: 3, person_name: 'Ali Valiyev', date: '2026-11-03', amount: 70, paid_amount: 70 },
      { id: 4, person_name: 'Bek', date: '2026-11-03', amount: 10, paid_amount: 0 },
      { id: 5, person_name: null, date: '2026-11-03', amount: 5, paid_amount: 0 },
    ]);
    expect(totals.get(debtPersonKey('ALI VALIYEV'))).toEqual({ remaining: 130, count: 2 });
    expect(totals.get(debtPersonKey('Bek'))).toEqual({ remaining: 10, count: 1 });
    expect(totals.get('')).toEqual({ remaining: 5, count: 1 });
    expect(totals.size).toBe(3);
  });
});

describe('summarizeDebts', () => {
  const debts = [
    { person_name: 'Ali', amount: 100_000, paid_amount: 30_000, status: 'partial' },
    { person_name: ' ali ', amount: 50_000, paid_amount: 0, status: 'unpaid' },
    { person_name: 'Bek', amount: '40000', paid_amount: '40000', status: 'paid' },
    { person_name: 'Vali', amount: 20_000, paid_amount: 25_000, status: 'partial' },
  ];

  it('gives the totals the page computed inline', () => {
    // The same expressions DebtsPage used before this function existed.
    const unpaid = debts.filter((debt) => debt.status !== 'paid');
    const outstanding = unpaid.reduce((sum, debt) => sum + calculateRemainingDebt(Number(debt.amount) || 0, Number(debt.paid_amount) || 0), 0);
    const debtors = new Set(unpaid.map((debt) => debt.person_name.trim().toLocaleLowerCase())).size;
    const paid = debts.reduce((sum, debt) => sum + (Number(debt.paid_amount) || 0), 0);
    expect(summarizeDebts(debts)).toEqual({ outstandingTotal: outstanding, debtorCount: debtors, paidTotal: paid });
  });

  it('counts a person once, leaves paid debts out of what is owed and never owes a negative amount', () => {
    expect(summarizeDebts(debts)).toEqual({ outstandingTotal: 120_000, debtorCount: 2, paidTotal: 95_000 });
  });

  it('counts people the way the list groups them: inner spacing and case ignored', () => {
    const spelled = [
      { person_name: 'Ali  Valiyev', amount: 10, paid_amount: 0, status: 'unpaid' },
      { person_name: 'ali valiyev', amount: 10, paid_amount: 0, status: 'unpaid' },
      { person_name: 'АЛИ', amount: 10, paid_amount: 0, status: 'unpaid' },
      { person_name: 'али', amount: 10, paid_amount: 0, status: 'unpaid' },
    ];
    expect(summarizeDebts(spelled).debtorCount).toBe(openDebtsByPerson(spelled.map((debt, index) => ({ ...debt, id: index, date: '2026-11-01' }))).size);
    expect(summarizeDebts(spelled).debtorCount).toBe(2);
  });

  it('is all zeros without debts', () => {
    expect(summarizeDebts([])).toEqual({ outstandingTotal: 0, debtorCount: 0, paidTotal: 0 });
  });
});

describe('debtsWithInvalidBalance', () => {
  it('flags an overpaid debt even when it is marked paid, and a remaining amount that does not add up', () => {
    const debts = [
      { id: 'ok', amount: 100_000, paid_amount: 30_000, remaining_amount: 70_000 },
      { id: 'paid', amount: '40000', paid_amount: '40000', remaining_amount: '0' },
      { id: 'overpaid', amount: 20_000, paid_amount: 25_000, remaining_amount: 0 },
      { id: 'drifted', amount: 50_000, paid_amount: 10_000, remaining_amount: 50_000 },
      { id: 'missing', amount: 50_000, paid_amount: 0, remaining_amount: null },
    ];
    expect(debtsWithInvalidBalance(debts).map((debt) => debt.id)).toEqual(['overpaid', 'drifted', 'missing']);
  });

  it('treats an unpaid debt without a paid amount as nothing paid and ignores sub-sum rounding', () => {
    expect(debtsWithInvalidBalance([
      { amount: 10_000, paid_amount: null, remaining_amount: 10_000 },
      { amount: '10000.40', paid_amount: '0', remaining_amount: '10000' },
    ])).toEqual([]);
  });
});

describe('suggestDebtors', () => {
  const debt = (id: string, person_name: string, date: string, amount: number, paid_amount = 0) => ({
    id, person_name, date, amount, paid_amount,
    status: paid_amount >= amount ? 'paid' : paid_amount > 0 ? 'partial' : 'unpaid',
  });
  const debts = [
    debt('1', 'abror aka', '2026-11-11', 106000),
    debt('2', 'Abror aka', '2026-11-12', 64000, 4000),
    debt('3', 'Аброр ака', '2026-12-08', 138000),
    debt('4', 'Alisher', '2026-11-15', 124000),
    debt('5', 'kozim aka', '2026-12-01', 20000, 20000),
    debt('6', 'nodir aka', '2026-11-26', 38000),
  ];

  it('suggests nothing for empty text', () => {
    expect(suggestDebtors(debts, '   ')).toEqual([]);
  });

  it('groups spellings of one person and shows the latest spelling with the open balance', () => {
    expect(suggestDebtors(debts, 'abr')).toEqual([
      { name: 'Abror aka', remaining: 166000, openCount: 2 },
      { name: 'Аброр ака', remaining: 138000, openCount: 1 },
    ]);
  });

  it('finds Cyrillic names from Latin text and the other way round', () => {
    expect(suggestDebtors(debts, 'Ab').map((s) => s.name)).toContain('Аброр ака');
    expect(suggestDebtors(debts, 'Ноди').map((s) => s.name)).toEqual(['nodir aka']);
  });

  it('ranks a word start before a match inside a word, and people who owe before paid ones', () => {
    expect(suggestDebtors(debts, 'aka').map((s) => s.name)).toEqual(['Abror aka', 'Аброр ака', 'nodir aka', 'kozim aka']);
    expect(suggestDebtors(debts, 'li').map((s) => s.name)).toEqual(['Alisher']);
  });

  it('keeps paid-off people as suggestions with nothing owed', () => {
    expect(suggestDebtors(debts, 'koz')).toEqual([{ name: 'kozim aka', remaining: 0, openCount: 0 }]);
  });

  it('hides the person whose name is already typed in full', () => {
    expect(suggestDebtors(debts, 'Alisher ')).toEqual([]);
  });

  it('respects the limit', () => {
    expect(suggestDebtors(debts, 'a', 2)).toHaveLength(2);
  });
});

describe('isNewDebtor', () => {
  const debts = [{ person_name: 'Abror aka' }, { person_name: 'nodir aka' }];
  it('is false for empty text', () => {
    expect(isNewDebtor(debts, '  ')).toBe(false);
  });
  it('is false for a person already in the ledger, whatever the case or spacing', () => {
    expect(isNewDebtor(debts, ' abror  AKA ')).toBe(false);
  });
  it('is true for a name no debt has', () => {
    expect(isNewDebtor(debts, 'abrr')).toBe(true);
    expect(isNewDebtor([], 'Alisher')).toBe(true);
  });
});
