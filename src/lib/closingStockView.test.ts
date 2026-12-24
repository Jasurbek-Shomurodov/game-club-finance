import { describe, expect, it } from 'vitest';
import { CLOSING_STOCK_VIEW_KEY, readClosingStockView, saveClosingStockView } from './closingStockView';

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

const brokenStorage = {
  getItem: () => { throw new Error('blocked'); },
  setItem: () => { throw new Error('blocked'); },
};

describe('closing stock view', () => {
  it('is cards until a choice is saved', () => {
    expect(readClosingStockView(memoryStorage())).toBe('cards');
    expect(readClosingStockView(null)).toBe('cards');
    expect(readClosingStockView(undefined)).toBe('cards');
  });

  it('remembers the saved view', () => {
    const storage = memoryStorage();
    expect(saveClosingStockView(storage, 'table')).toBe(true);
    expect(storage.getItem(CLOSING_STOCK_VIEW_KEY)).toBe('table');
    expect(readClosingStockView(storage)).toBe('table');
    expect(saveClosingStockView(storage, 'cards')).toBe(true);
    expect(readClosingStockView(storage)).toBe('cards');
  });

  it('ignores a value that is not a view', () => {
    expect(readClosingStockView(memoryStorage({ [CLOSING_STOCK_VIEW_KEY]: 'grid' }))).toBe('cards');
    expect(readClosingStockView(memoryStorage({ [CLOSING_STOCK_VIEW_KEY]: '' }))).toBe('cards');
  });

  it('falls back to cards and reports the failure when storage is blocked', () => {
    expect(readClosingStockView(brokenStorage)).toBe('cards');
    expect(saveClosingStockView(brokenStorage, 'table')).toBe(false);
    expect(saveClosingStockView(null, 'table')).toBe(false);
  });
});
