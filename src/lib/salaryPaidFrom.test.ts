import { describe, expect, it } from 'vitest';
import { parseCollectionBalances } from '@/lib/calculations/collectedMoney';
import { NO_MONEY_SOURCE_HOLDINGS, type MoneySourceHoldings } from '@/lib/calculations/moneySourceHeld';
import {
  capSalaryPaymentAmount,
  salaryEntryMoneySource,
  salaryOverdrawRefused,
  salaryPaymentHeld,
  salaryPaymentLimit,
  salaryPaymentMethods,
  salaryPaymentRequest,
  salaryPaymentSources,
  salaryPaymentSuggestion,
  withSalaryPaymentChoice,
  withSalaryPaymentSource,
} from './salaryPaidFrom';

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

describe('what a salary payment\'s source holds', () => {
  const holdings: MoneySourceHoldings = {
    methodLeft: { cash: 900_000, terminal: 200_000, card: 0, playstation: 0, usd: 0 },
    collected: parseCollectionBalances({
      cash: { till: 500_000, collected: 300_000 },
      terminal: { till: 250_000, collected: 80_000 },
      bar: { till: 60_000.4, collected: 25_000 },
    }),
    reserveSums: 1_000_000,
  };

  it('reads each source as the expense form does, with the bar till for Bar money', () => {
    expect(salaryPaymentHeld('game_club', 'cash', holdings)).toBe(500_000);
    expect(salaryPaymentHeld('game_club', 'terminal', holdings)).toBe(200_000);
    expect(salaryPaymentHeld('collected', 'terminal', holdings)).toBe(80_000);
    expect(salaryPaymentHeld('bar', 'cash', holdings)).toBe(60_000);
    expect(salaryPaymentHeld('bar', 'card', holdings)).toBeNull();
  });

  it('reads the method the payment is sent with: the reserve\'s sums, collected bar money\'s cash', () => {
    expect(salaryPaymentHeld('reserve', 'terminal', holdings)).toBe(1_000_000);
    expect(salaryPaymentHeld('collected_bar', 'terminal', holdings)).toBe(25_000);
  });

  it('limits nothing while the figures are unknown', () => {
    expect(salaryPaymentHeld('game_club', 'cash', NO_MONEY_SOURCE_HOLDINGS)).toBeNull();
    expect(salaryPaymentLimit('reserve', 'cash', 5_000_000, NO_MONEY_SOURCE_HOLDINGS)).toEqual({ available: null, over: false, blocked: false });
  });

  it('blocks an amount above what the till, collected money or the reserve holds, and only warns for the bar till', () => {
    expect(salaryPaymentLimit('game_club', 'cash', 500_000, holdings)).toEqual({ available: 500_000, over: false, blocked: false });
    expect(salaryPaymentLimit('game_club', 'cash', 500_001, holdings)).toEqual({ available: 500_000, over: true, blocked: true });
    expect(salaryPaymentLimit('collected', 'cash', 400_000, holdings)).toMatchObject({ over: true, blocked: true });
    expect(salaryPaymentLimit('collected_bar', 'cash', 30_000, holdings)).toMatchObject({ over: true, blocked: true });
    expect(salaryPaymentLimit('reserve', 'cash', 1_000_001, holdings)).toMatchObject({ over: true, blocked: true });
    expect(salaryPaymentLimit('bar', 'cash', 70_000, holdings)).toEqual({ available: 60_000, over: true, blocked: false });
    expect(salaryOverdrawRefused('bar')).toBe(false);
    expect(salaryOverdrawRefused('game_club')).toBe(true);
  });

  it('checks nothing before an amount is typed', () => {
    expect(salaryPaymentLimit('game_club', 'cash', 0, holdings).over).toBe(false);
    expect(salaryPaymentLimit('game_club', 'cash', Number.NaN, holdings).over).toBe(false);
  });
});

describe('the salary amount is capped at what the source holds (SAL-R76)', () => {
  it('takes the whole available amount when more is typed', () => {
    expect(capSalaryPaymentAmount('4 324 324 234', 218015)).toBe('218 015');
  });

  it('keeps an amount at or below the available one', () => {
    expect(capSalaryPaymentAmount('218 015', 218015)).toBe('218 015');
    expect(capSalaryPaymentAmount('100 000', 218015)).toBe('100 000');
    expect(capSalaryPaymentAmount('', 218015)).toBe('');
  });

  it('caps at 0 when nothing is left, and at whole sums', () => {
    expect(capSalaryPaymentAmount('5 000', 0)).toBe('0');
    expect(capSalaryPaymentAmount('5 000', -300)).toBe('0');
    expect(capSalaryPaymentAmount('5 000', 1200.6)).toBe('1 200');
  });

  it('leaves the amount alone while the figure is unknown', () => {
    expect(capSalaryPaymentAmount('4 324 324 234', null)).toBe('4 324 324 234');
  });
});

describe('the record form starts where the money is (SAL-R79)', () => {
  // A closed day: every Game Club method went into collected money.
  const closedDay: MoneySourceHoldings = {
    methodLeft: { cash: 4_538_000, terminal: 14_514_000, card: 0, playstation: 0, usd: 0 },
    collected: parseCollectionBalances({
      cash: { till: 0, collected: 4_538_000 },
      terminal: { till: 0, collected: 14_514_000 },
      bar: { till: 0, collected: 0 },
    }),
    reserveSums: 3_000_000,
  };
  const enabledMethods = ['cash', 'terminal'] as const;
  const ownerSources = salaryPaymentSources({ isOwner: true, canPayFromCollected: true, collectedBarHeld: 0, current: 'game_club', enabledMethods });
  const adminSources = salaryPaymentSources({ isOwner: false, canPayFromCollected: false, collectedBarHeld: 0, current: 'game_club', enabledMethods });
  const form = { id: 'r1', payment_source: 'game_club' as const, payment_method: 'terminal' as const, amount: '' };

  it('suggests collected money in the same method when the till holds nothing', () => {
    expect(salaryPaymentSuggestion({ sources: ownerSources, source: 'game_club', method: 'terminal', enabledMethods, holdings: closedDay }))
      .toEqual({ source: 'collected', method: 'terminal', held: 14_514_000, offered: true });
  });

  it('suggests nothing while the till holds money or nothing is known, and never the reserve', () => {
    const open = { ...closedDay, collected: parseCollectionBalances({ cash: { till: 200_000, collected: 0 }, terminal: { till: 0, collected: 0 }, bar: { till: 0, collected: 0 } }) };
    expect(salaryPaymentSuggestion({ sources: ownerSources, source: 'game_club', method: 'cash', enabledMethods, holdings: open })).toBeNull();
    expect(salaryPaymentSuggestion({ sources: ownerSources, source: 'game_club', method: 'cash', enabledMethods, holdings: NO_MONEY_SOURCE_HOLDINGS })).toBeNull();
    const nothingButTheReserve = { ...closedDay, collected: parseCollectionBalances({ cash: { till: 0, collected: 0 }, terminal: { till: 0, collected: 0 }, bar: { till: 0, collected: 0 } }) };
    expect(salaryPaymentSuggestion({ sources: ownerSources, source: 'game_club', method: 'cash', enabledMethods, holdings: nothingButTheReserve })).toBeNull();
  });

  it('never offers collected money to a member without the collection feature', () => {
    expect(salaryPaymentSuggestion({ sources: adminSources, source: 'game_club', method: 'terminal', enabledMethods, holdings: closedDay }))
      .toEqual({ source: 'collected', method: 'terminal', held: 14_514_000, offered: false });
  });

  it('applies a suggestion through the source rule: a new request id, then the method', () => {
    let ids = 0;
    const newId = () => `new-${++ids}`;
    expect(withSalaryPaymentChoice(form, { source: 'collected', method: 'terminal' }, enabledMethods, newId))
      .toEqual({ ...form, id: 'new-1', payment_source: 'collected' });
    expect(withSalaryPaymentChoice(form, { source: 'collected', method: 'cash' }, enabledMethods, newId))
      .toEqual({ ...form, id: 'new-2', payment_source: 'collected', payment_method: 'cash' });
    // The same source, another method: the request id stays, as when the method is picked by hand.
    expect(withSalaryPaymentChoice(form, { source: 'game_club', method: 'cash' }, enabledMethods, newId))
      .toEqual({ ...form, payment_method: 'cash' });
    // Nothing to change: the same form back.
    expect(withSalaryPaymentChoice(form, { source: 'game_club', method: 'terminal' }, enabledMethods, newId)).toBe(form);
    // Collected bar money pays in cash only, whatever the method asked.
    expect(withSalaryPaymentChoice(form, { source: 'collected_bar', method: 'terminal' }, enabledMethods, newId))
      .toEqual({ ...form, id: 'new-3', payment_source: 'collected_bar', payment_method: 'cash' });
  });

  it('keeps the amount cap working after the switch (SAL-R76): it follows the new source', () => {
    const switched = withSalaryPaymentChoice({ ...form, amount: '20 000 000' }, { source: 'collected', method: 'terminal' }, enabledMethods, () => 'x');
    const available = salaryPaymentHeld(switched.payment_source, switched.payment_method, closedDay);
    expect(available).toBe(14_514_000);
    expect(capSalaryPaymentAmount(switched.amount, available)).toBe('14 514 000');
  });
});
