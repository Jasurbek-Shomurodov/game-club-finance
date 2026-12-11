import { describe, expect, it } from 'vitest';
import { buildShortageChargeNotice, productsLabel } from './shortageChargeNotification';

const base = { employee: 'Izzat', amount: 1_250_000, basis: 'sale' as const, units: 32, products: 8, from: '2026-12-08', to: '2026-12-08', owesForShortages: 3_400_000, by: 'Jasurbek' };

describe('buildShortageChargeNotice', () => {
  it('names the branch, the sum and its price, the units, products and day, and the whole debt', () => {
    expect(buildShortageChargeNotice({ ...base, branch: 'Амир Темур' }).split('\n')).toEqual([
      '📦 Недостача бара на сотрудника · Амир Темур: Izzat',
      '💰 Сумма: 1 250 000 UZS (по цене продажи)',
      '🧾 32 шт. · 8 товаров · 8 декабря',
      '📉 Должен за недостачи: 3 400 000 UZS',
      '✍️ Jasurbek',
    ]);
  });

  it('reads cost price, a span of days, fractional units and the owner\'s comment', () => {
    expect(buildShortageChargeNotice({ ...base, basis: 'cost', units: 10.667, products: 1, from: '2026-12-01', to: '2026-12-08', comment: 'пересчёт' }).split('\n')).toEqual([
      '📦 Недостача бара на сотрудника: Izzat',
      '💰 Сумма: 1 250 000 UZS (по себестоимости)',
      '🧾 10,67 шт. · 1 товар · 1 декабря – 8 декабря',
      '📉 Должен за недостачи: 3 400 000 UZS',
      '✍️ Jasurbek: пересчёт',
    ]);
  });

  it('declines the products word', () => {
    expect([1, 2, 4, 5, 11, 12, 21, 22, 25, 101, 111].map(productsLabel)).toEqual([
      '1 товар', '2 товара', '4 товара', '5 товаров', '11 товаров', '12 товаров', '21 товар', '22 товара', '25 товаров', '101 товар', '111 товаров',
    ]);
  });
});
