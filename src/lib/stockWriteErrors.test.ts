import { describe, expect, it } from 'vitest';
import { classifyStockWriteError, laterStockBelowZeroDay, writeOffAvailableQuantity } from './stockWriteErrors';

describe('classifyStockWriteError', () => {
  it('maps the inventory RPC error codes to stable kinds', () => {
    expect(classifyStockWriteError({ code: '42501', message: 'Admins can only save the current business day.' })).toBe('adminPastDate');
    expect(classifyStockWriteError({ code: '42501', message: 'Only a club owner can create or change an inventory adjustment.' })).toBe('adjustmentOwnerOnly');
    expect(classifyStockWriteError({ code: '42501', message: 'Not authorized to save stock counts for this club.' })).toBe('permission');
    expect(classifyStockWriteError({ code: '22008' })).toBe('futureDate');
    expect(classifyStockWriteError({ code: '23503' })).toBe('productUnavailable');
    expect(classifyStockWriteError({ code: '23514', message: 'Archived products cannot receive new stock operations.' })).toBe('productUnavailable');
    expect(classifyStockWriteError({ code: '23514', message: 'Historical change makes the saved stock count on 2026-01-02 invalid' })).toBe('laterCountInvalid');
    expect(classifyStockWriteError({ code: '23514', message: 'Closing stock exceeds available stock.' })).toBe('invalid');
    expect(classifyStockWriteError({ code: '23514', message: 'Cannot delete purchase because current stock is lower than its quantity.' })).toBe('insufficientStock');
    expect(classifyStockWriteError({ code: '22023' })).toBe('invalid');
    expect(classifyStockWriteError({ code: '55000' })).toBe('closedDay');
    expect(classifyStockWriteError({ code: 'P0002' })).toBe('notFound');
  });

  it('recognises the write-off refusals of record_stock_write_off by their hint', () => {
    const exceeds = { code: '23514', message: 'Write-off exceeds the stock left for this product.', details: '6', hint: 'write_off_exceeds_stock' };
    expect(classifyStockWriteError(exceeds)).toBe('writeOffExceedsStock');
    expect(writeOffAvailableQuantity(exceeds)).toBe(6);
    expect(classifyStockWriteError({ code: '23514', message: 'This product already carries an inventory adjustment.', hint: 'write_off_has_adjustment' }))
      .toBe('writeOffHasAdjustment');
    expect(writeOffAvailableQuantity({ code: '23514', hint: 'write_off_has_adjustment', details: '6' })).toBeNull();
    expect(writeOffAvailableQuantity({ ...exceeds, details: 'n/a' })).toBeNull();
    expect(writeOffAvailableQuantity(null)).toBeNull();
  });

  it('recognises the sold-entry refusal of a change that takes a later day below zero (223)', () => {
    const refusal = {
      code: '23514',
      message: 'This change takes stock below zero on 2026-10-02 for product p1, a later day whose sales are already saved.',
      details: '{"date": "2026-10-02", "product_id": "p1"}',
      hint: 'later_stock_below_zero',
    };
    expect(classifyStockWriteError(refusal)).toBe('laterStockBelowZero');
    expect(laterStockBelowZeroDay(refusal)).toEqual({ date: '2026-10-02', productId: 'p1' });
    expect(laterStockBelowZeroDay({ ...refusal, details: '{"date": "2026-10-02"}' })).toEqual({ date: '2026-10-02', productId: null });
    expect(laterStockBelowZeroDay({ ...refusal, details: 'not json' })).toBeNull();
    expect(laterStockBelowZeroDay({ ...refusal, details: '{"date": "yesterday"}' })).toBeNull();
    expect(laterStockBelowZeroDay({ ...refusal, hint: 'write_off_exceeds_stock' })).toBeNull();
    expect(laterStockBelowZeroDay(null)).toBeNull();
  });

  it('falls back to unknown for network and unrecognised errors', () => {
    expect(classifyStockWriteError(null)).toBe('unknown');
    expect(classifyStockWriteError({ message: 'Failed to fetch' })).toBe('unknown');
  });
});
