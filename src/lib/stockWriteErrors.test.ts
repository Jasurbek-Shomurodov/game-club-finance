import { describe, expect, it } from 'vitest';
import { archivedIngredientId, classifyStockWriteError, closedMonthOf, ingredientShortage, laterStockBelowZeroDay, writeOffAvailableQuantity } from './stockWriteErrors';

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
    // A month an owner closed (278), with the month in the detail; a delivery's detail has its line instead.
    expect(classifyStockWriteError({ code: '55000', hint: 'month_closed' })).toBe('monthClosed');
    expect(closedMonthOf({ code: '55000', hint: 'month_closed', details: '2026-12' })).toBe('2026-12');
    expect(closedMonthOf({ code: '55000', hint: 'month_closed', details: '{"line": 2}' })).toBeNull();
    expect(closedMonthOf({ code: '55000', details: '2026-12' })).toBeNull();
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

  it('recognises the refusals of record_stock_count by their hint (269)', () => {
    expect(classifyStockWriteError({ code: '23514', message: 'This product already carries another write-off.', hint: 'count_has_write_off' })).toBe('countHasWriteOff');
    expect(classifyStockWriteError({ code: '23514', message: 'The stock of this product has changed.', hint: 'stock_changed_since_count' })).toBe('stockChangedSinceCount');
    expect(classifyStockWriteError({ code: '23514', message: 'This shortage is charged to an employee: reverse the charge first.', hint: 'shortage_charged' })).toBe('shortageCharged');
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

it('recognises the refusal of sales an ingredient does not cover, with both amounts (263)', () => {
  const refusal = {
    code: '23514',
    message: 'The sales of 2026-12-29 need more of ingredient s1 than is left: 1040 of 1000.',
    details: '{"date": "2026-12-29", "needed": 1040, "available": 1000, "ingredient_id": "s1"}',
    hint: 'ingredient_below_zero',
  };
  expect(classifyStockWriteError(refusal)).toBe('ingredientShort');
  expect(ingredientShortage(refusal)).toEqual({ ingredientId: 's1', needed: 1040, available: 1000 });
  expect(ingredientShortage({ ...refusal, details: 'not json' })).toBeNull();
  expect(ingredientShortage({ ...refusal, details: '{"needed": 1}' })).toBeNull();
  expect(ingredientShortage({ ...refusal, hint: 'later_stock_below_zero' })).toBeNull();
});

it('names the deleted ingredient a past change would have to move (263)', () => {
  const refusal = { code: '23514', message: 'Archived products cannot receive new stock operations.', details: '{"date": "2026-12-28", "ingredient_id": "s1"}', hint: 'ingredient_archived' };
  expect(classifyStockWriteError(refusal)).toBe('ingredientArchived');
  expect(archivedIngredientId(refusal)).toBe('s1');
  expect(archivedIngredientId({ ...refusal, details: 'x' })).toBeNull();
  expect(archivedIngredientId({ ...refusal, hint: null })).toBeNull();
  // Any other archived product keeps the general message.
  expect(classifyStockWriteError({ ...refusal, hint: null })).toBe('productUnavailable');
});
