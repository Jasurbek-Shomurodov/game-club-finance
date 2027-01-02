import { describe, expect, it } from 'vitest';
import { expenseMoneySource, isDayTillSource } from './expenseMoneySource';

describe('expenseMoneySource', () => {
  it('reads Game Club money when nothing else paid it', () => {
    expect(expenseMoneySource({ paymentMethod: 'cash', paymentSource: 'game_club' })).toBe('game_club');
    expect(expenseMoneySource({ paymentMethod: 'cash', paymentSource: null })).toBe('game_club');
    expect(expenseMoneySource({})).toBe('game_club');
  });

  it('reads Bar money from the bar source', () => {
    expect(expenseMoneySource({ paymentMethod: 'cash', paymentSource: 'bar' })).toBe('bar');
  });

  it('reads collected money when collected money paid it', () => {
    expect(expenseMoneySource({ paymentMethod: 'cash', paymentSource: 'game_club', paidFromCollected: true })).toBe('collected');
  });

  it('reads the reserve from paid_from_reserve, and from a dollar payment', () => {
    expect(expenseMoneySource({ paidFromReserve: true, paymentMethod: 'cash', paymentSource: 'game_club' })).toBe('reserve');
    expect(expenseMoneySource({ paymentMethod: 'usd', paymentSource: 'game_club' })).toBe('reserve');
  });

  it('lets the reserve win over collected money and the bar', () => {
    expect(expenseMoneySource({ paidFromReserve: true, paymentSource: 'bar', paidFromCollected: true })).toBe('reserve');
    expect(expenseMoneySource({ paymentMethod: 'usd', paymentSource: 'bar' })).toBe('reserve');
  });

  it('reads collected bar money for a bar expense collected money paid (201)', () => {
    expect(expenseMoneySource({ paymentMethod: 'cash', paymentSource: 'bar', paidFromCollected: true })).toBe('collected_bar');
  });
});

describe('isDayTillSource', () => {
  it('closes only the tills with their day: collected money and the reserve can still pay', () => {
    expect((['game_club', 'bar', 'collected', 'collected_bar', 'reserve'] as const).filter(isDayTillSource)).toEqual(['game_club', 'bar']);
  });
});
