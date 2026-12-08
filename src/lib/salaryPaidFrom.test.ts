import { describe, expect, it } from 'vitest';
import { salaryEntryMoneySource, salaryPaymentMethods, salaryPaymentRequest, salaryPaymentSources, withSalaryPaymentSource } from './salaryPaidFrom';

describe('salary "Paid from" sources (212)', () => {
  const options = { isOwner: true, canPayFromCollected: true, collectedBarHeld: 0, current: 'game_club' as const, enabledMethods: ['cash', 'terminal'] as const };

  it('offers an owner everything the expense form offers, the reserve last', () => {
    expect(salaryPaymentSources({ ...options, collectedBarHeld: 500 })).toEqual(['game_club', 'collected', 'bar', 'collected_bar', 'reserve']);
  });

  it('offers collected bar money only while it holds something, or once chosen', () => {
    expect(salaryPaymentSources(options)).toEqual(['game_club', 'collected', 'bar', 'reserve']);
    expect(salaryPaymentSources({ ...options, collectedBarHeld: null })).toEqual(['game_club', 'collected', 'bar', 'reserve']);
    expect(salaryPaymentSources({ ...options, current: 'collected_bar' })).toContain('collected_bar');
  });

  it('never offers the reserve to an admin, and collected money only with the collection feature', () => {
    const admin = { ...options, isOwner: false, collectedBarHeld: 500 };
    expect(salaryPaymentSources(admin)).toEqual(['game_club', 'collected', 'bar', 'collected_bar']);
    expect(salaryPaymentSources({ ...admin, canPayFromCollected: false })).toEqual(['game_club', 'bar']);
  });

  it('does not offer the reserve to a club without cash: its sums are saved as cash (153)', () => {
    expect(salaryPaymentSources({ ...options, enabledMethods: ['terminal', 'card'] })).toEqual(['game_club', 'collected', 'bar']);
  });

  it('gives the form a new request id when the source changes, and keeps a method the new source offers', () => {
    const form = { id: 'first', payment_source: 'game_club' as const, payment_method: 'terminal' as const, amount: '50000' };
    let minted = 0;
    const newId = () => `id-${++minted}`;
    expect(withSalaryPaymentSource(form, 'game_club', ['cash', 'terminal'], newId)).toBe(form);
    expect(withSalaryPaymentSource(form, 'collected', ['cash', 'terminal'], newId)).toEqual({ ...form, id: 'id-1', payment_source: 'collected' });
    expect(withSalaryPaymentSource(form, 'collected_bar', ['cash', 'terminal'], newId)).toEqual({ ...form, id: 'id-2', payment_source: 'collected_bar', payment_method: 'cash' });
    // The reserve has no method: what was picked stays, and the API saves the sums as cash.
    expect(withSalaryPaymentSource(form, 'reserve', ['cash', 'terminal'], newId)).toEqual({ ...form, id: 'id-3', payment_source: 'reserve' });
  });

  it('gives the reserve no method choice and collected bar money cash only', () => {
    expect(salaryPaymentMethods('reserve', ['cash', 'terminal'])).toEqual([]);
    expect(salaryPaymentMethods('collected_bar', ['terminal'])).toEqual(['cash']);
    expect(salaryPaymentMethods('collected', ['cash', 'terminal'])).toEqual(['cash', 'terminal']);
    expect(salaryPaymentMethods('bar', ['cash', 'card'])).toEqual(['cash', 'card']);
  });

  it('sends the side, method and paidFrom the API expects', () => {
    expect(salaryPaymentRequest('game_club', 'terminal')).toEqual({ paymentSource: 'game_club', paymentMethod: 'terminal' });
    expect(salaryPaymentRequest('bar', 'cash')).toEqual({ paymentSource: 'bar', paymentMethod: 'cash' });
    expect(salaryPaymentRequest('collected', 'card')).toEqual({ paymentSource: 'game_club', paymentMethod: 'card', paidFrom: 'collected' });
    expect(salaryPaymentRequest('collected_bar', 'terminal')).toEqual({ paymentSource: 'bar', paymentMethod: 'cash', paidFrom: 'collected' });
    // The reserve's sums are stored as Game Club cash, whatever method was last picked.
    expect(salaryPaymentRequest('reserve', 'terminal')).toEqual({ paymentSource: 'game_club', paymentMethod: 'cash', paidFrom: 'reserve' });
  });

  it('reads a recorded payment\'s source from its linked expense', () => {
    expect(salaryEntryMoneySource({ payment_source: 'game_club' })).toBe('game_club');
    expect(salaryEntryMoneySource({ payment_source: 'bar' })).toBe('bar');
    expect(salaryEntryMoneySource({ payment_source: 'game_club', paid_from_reserve: true })).toBe('reserve');
    expect(salaryEntryMoneySource({ payment_source: 'game_club', paid_from_collected: true })).toBe('collected');
    expect(salaryEntryMoneySource({ payment_source: 'bar', paid_from_collected: true })).toBe('collected_bar');
  });
});
