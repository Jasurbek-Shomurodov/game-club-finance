import { describe, expect, it } from 'vitest';
import { debtsAddedInRange, debtsOpenOn, debtsPeriodFilterFromParams } from './debtPeriod';

const debt = (id: string, date: string, amount: number, paid: number, status = paid >= amount ? 'paid' : paid > 0 ? 'partial' : 'unpaid') => ({
  id,
  person_name: id,
  date,
  amount,
  paid_amount: paid,
  remaining_amount: amount - paid,
  status,
});

describe('debtsPeriodFilterFromParams', () => {
  it('reads a range or a day from the URL and ignores anything else', () => {
    expect(debtsPeriodFilterFromParams({ from: '2026-11-12', to: '2026-11-12' })).toEqual({ kind: 'added', from: '2026-11-12', to: '2026-11-12' });
    expect(debtsPeriodFilterFromParams({ from: '2026-11-20', to: '2026-11-01' })).toEqual({ kind: 'added', from: '2026-11-01', to: '2026-11-20' });
    expect(debtsPeriodFilterFromParams({ asOf: '2026-10-31', from: '2026-11-01', to: '2026-11-02' })).toEqual({ kind: 'openOn', asOf: '2026-10-31' });
    expect(debtsPeriodFilterFromParams({ from: '2026-11-01' })).toBeNull();
    expect(debtsPeriodFilterFromParams({ from: '2026-02-30', to: '2026-03-01' })).toBeNull();
    expect(debtsPeriodFilterFromParams({ asOf: 'yesterday' })).toBeNull();
    expect(debtsPeriodFilterFromParams({})).toBeNull();
  });
});

describe('debtsAddedInRange', () => {
  it('lists the debts dated in the range, paid or not, with what each owes now', () => {
    const view = debtsAddedInRange([
      debt('a', '2026-11-11', 100_000, 0),
      debt('b', '2026-11-12', 200_000, 50_000),
      debt('c', '2026-11-12', 100_000, 100_000),
      debt('d', '2026-11-13', 900_000, 0),
    ], { from: '2026-11-12', to: '2026-11-12' });

    expect(view.rows.map((row) => [row.debt.id, row.remaining])).toEqual([['b', 150_000], ['c', 0]]);
    // The figure the link came from is the principal added that day.
    expect(view.total).toBe(300_000);
  });
});

describe('debtsOpenOn', () => {
  it('rebuilds each debt\'s balance on the day from today\'s and the payments made after it', () => {
    const view = debtsOpenOn([
      debt('a', '2026-10-05', 300_000, 300_000),
      debt('b', '2026-10-20', 500_000, 100_000),
      debt('c', '2026-11-02', 700_000, 0),
      debt('d', '2026-10-01', 50_000, 50_000),
    ], [
      { debt_id: 'a', date: '2026-11-03', amount: 200_000 },
      { debt_id: 'b', date: '2026-10-25', amount: 100_000 },
      { debt_id: 'd', date: '2026-10-30', amount: 50_000 },
    ], '2026-10-31');

    // a: paid off in November, so 200 000 was still owed on 31 Oct; c was not yet a debt; d was settled by then.
    expect(view.rows.map((row) => [row.debt.id, row.remaining])).toEqual([['b', 400_000], ['a', 200_000]]);
    expect(view.total).toBe(600_000);
    // The row keeps the debt as it is now, for its details sheet.
    expect(view.rows[1].debt.status).toBe('paid');
  });
});
