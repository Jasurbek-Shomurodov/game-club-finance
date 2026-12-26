import { expect, it } from 'vitest';
import { PAYMENT_GRID, withQrField } from './paymentGrid';

const fields = (...keys: string[]) => keys.map((key) => ({ key: `${key}_income` }));
const placed = (...keys: string[]) => withQrField(fields(...keys)).map((field) => (field === 'qr_income' ? 'QR' : field.key.replace('_income', '')));

it('has the QR field whatever methods the club has switched on, after Terminal, else Cash, else first', () => {
  expect(placed('cash', 'terminal', 'card', 'playstation')).toEqual(['cash', 'terminal', 'QR', 'card', 'playstation']);
  expect(placed('terminal', 'playstation')).toEqual(['terminal', 'QR', 'playstation']);
  expect(placed('cash', 'card', 'playstation')).toEqual(['cash', 'QR', 'card', 'playstation']);
  expect(placed('card', 'playstation')).toEqual(['QR', 'card', 'playstation']);
  expect(placed('playstation')).toEqual(['QR', 'playstation']);
});

it('has a layout for every number of fields a club can have', () => {
  for (let count = 1; count <= 5; count += 1) expect(PAYMENT_GRID[count], String(count)).toBeTruthy();
});
